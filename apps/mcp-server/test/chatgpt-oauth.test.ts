import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { jwtVerify } from 'jose'
import type { AdapterFactory, AdapterPayload } from 'oidc-provider'
import { Pool } from 'pg'
import { createOmniaMcpHandler } from '../src/server.js'
import { createChatgptOAuthHandler } from '../src/chatgpt/oauth.js'
import { scopes } from '../src/chatgpt/mcp.js'
import { postgresAdapter, postgresLoginFlows, type LoginDecision, type LoginFlows } from '../src/chatgpt/storage.js'

const accountId = '11111111-1111-4111-8111-111111111111'
const secondAccountId = '22222222-2222-4222-8222-222222222222'
const legacyKey = 'omnia_mcp_' + 'a'.repeat(43)
const legacyCapability = 'omnia_cap_' + 'b'.repeat(43)
const secret = () => randomBytes(32).toString('base64url')

function local(server:Server) {
  return new Promise<string>(resolve=>server.listen(0,'127.0.0.1',()=>{
    resolve('http://127.0.0.1:'+(server.address() as {port:number}).port)
  }))
}

function stores() {
  const retainedClients=new Set<string>()
  let registrationsAllowed=true
  const factory:AdapterFactory = (model:string) => {
    const values=new Map<string,AdapterPayload>()
    const findBy=(key:'uid'|'userCode',value:string)=>[...values.values()].find(payload=>payload[key]===value)
    return {
      async upsert(id,data){values.set(id,structuredClone(data))},
      async find(id){return values.get(id)},
      async findByUid(uid){return findBy('uid',uid)},
      async findByUserCode(code){return findBy('userCode',code)},
      async consume(id){
        const value=values.get(id)
        if (!value || value.consumed) throw new Error('Already used')
        value.consumed=Math.floor(Date.now()/1000)
      },
      async destroy(id){values.delete(id)},
      async revokeByGrantId(id){for(const [key,value] of values) if(value.grantId===id) values.delete(key)},
    }
  }
  const adapter=Object.assign(factory,{
    async allowRegistration(){return registrationsAllowed},
    async retainClient(clientId:string){retainedClients.add(clientId)},
  })
  const pending=new Map<string,{uid:string;requested:string[];decision?:LoginDecision;proof?:string}>()
  const flows:LoginFlows = {
    async start(uid,requested){const id=secret();pending.set(id,{uid,requested});return id},
    async inspect(id){const flow=pending.get(id);return flow && !flow.decision?flow:undefined},
    async complete(id,decision){const flow=pending.get(id);if(flow&&!flow.decision){flow.decision=decision;flow.proof=secret();return {uid:flow.uid,proof:flow.proof}}},
    async take(id,uid,proof){const flow=pending.get(id);if(flow?.uid===uid&&flow.proof===proof&&flow.decision){pending.delete(id);return flow.decision}},
  }
  return {adapter,flows,retainedClients,setRegistrationsAllowed:(allowed:boolean)=>{registrationsAllowed=allowed}}
}

test('Postgres OAuth adapter bounds DCR registrations and retains authorized clients',async()=>{
  const queries:{sql:string;values?:unknown[]}[]=[]
  const pool={
    async query(sql:string,values?:unknown[]){queries.push({sql,values});return {rows:[],rowCount:0}},
  } as unknown as Pool
  const adapter=postgresAdapter(pool)
  await adapter('Client').upsert('registered-client',{clientId:'registered-client'} as AdapterPayload)
  await adapter('AccessToken').upsert('ephemeral-token',{jti:'ephemeral-token'} as AdapterPayload)

  assert.equal(queries[0]?.values?.[3],7*24*60*60)
  assert.match(queries[0]?.sql ?? '',/now\(\)\+\$4\*interval '1 second'/)
  assert.equal(queries[2]?.values?.[3],3600)

  assert.equal(await adapter.allowRegistration(),false)
  assert.match(queries[3]?.sql ?? '',/existing\.data->>'count'/)
  assert.equal(queries[3]?.values?.[1],100)
  await adapter.retainClient('authorized-client')
  assert.match(queries[4]?.sql ?? '',/interval '365 days'/)
})

test('ChatGPT OAuth negotiates PKCE, scopes, tools, refresh and revocation over HTTP', async t=>{
  const key=secret(), bridgeKey=secret(), clientSecret=secret(), clientId='chatgpt-test'
  const callback='https://chatgpt.example/callback'
  const upstreamCalls:string[]=[]
  let useWrites=false
  let expectedAccountId=accountId
  const updatedAt='2026-10-04T12:00:00.123456+00:00'
  const mockApi=createServer(async (req,res)=>{
    const auth=req.headers.authorization ?? ''
    const finish=(status:number, data:unknown, etag?:string)=>{
      res.statusCode=status
      res.setHeader('Content-Type','application/json')
      res.setHeader('X-Request-Id',accountId)
      if(etag)res.setHeader('ETag',etag)
      res.end(JSON.stringify({data,requestId:accountId}))
    }
    if(req.url==='/api/v1/mcp/exchange'){
      for await(const _ of req) { /* Drain body. */ }
      finish(201,{id:accountId,audience:'api',token:legacyCapability,scopes,expiresAt:'2999-01-01T00:00:00Z'})
      return
    }
    try{
      const {payload}=await jwtVerify(auth.replace(/^Bearer omnia_chatgpt_/,''),{kty:'oct',k:key},{
        issuer,audience:'urn:omnia:api:chatgpt-mcp',typ:'omnia-chatgpt+jwt',
      })
      assert.equal(payload.sub,expectedAccountId)
      assert.ok((payload.scopes as string[]).includes('tasks:read'))
      assert.ok(!(payload.scopes as string[]).some(scope=>scope==='balancetes:write'||scope==='balancetes:delete'))
      if(req.url?.startsWith('/api/v1/balancetes')){
        res.statusCode=403
        res.setHeader('Content-Type','application/json')
        res.setHeader('X-Request-Id',accountId)
        res.end(JSON.stringify({error:{code:'INSUFFICIENT_SCOPE',message:'Required scope is missing'},requestId:accountId}))
        return
      }
      if(req.method==='POST'&&req.url==='/api/v1/tasks'&&!(payload.scopes as string[]).includes('tasks:create')){
        res.statusCode=403
        res.setHeader('Content-Type','application/json')
        res.setHeader('X-Request-Id',accountId)
        res.end(JSON.stringify({error:{code:'INSUFFICIENT_SCOPE',message:'Required scope is missing'},requestId:accountId}))
        return
      }
      upstreamCalls.push(req.url ?? '')
      if(useWrites){
        assert.equal(req.method,'POST')
        assert.equal(req.headers['idempotency-key'],'retry-create')
        assert.ok((payload.scopes as string[]).includes('tasks:create'))
        for await(const _ of req) { /* Drain body. */ }
        finish(201,{id:accountId,updatedAt},'"'+Buffer.from(updatedAt).toString('base64url')+'"')
        return
      }
      finish(200,[])
    } catch(err) {
      res.statusCode=500
      res.end()
      throw err
    }
  })
  const apiOrigin=await local(mockApi)
  t.after(()=>mockApi.close())

  const server=createServer((req,res)=>void oauth(req,res))
  const issuer=await local(server)
  t.after(()=>server.close())
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  const pool=process.env.OMNIA_CHATGPT_TEST_POSTGRES==='true'
    ? new Pool({host:'127.0.0.1',port:55432,user:'postgres',password:'omnia_tasks_test_only',database:'postgres'})
    : undefined
  if (pool) t.after(()=>pool.end())
  const localStores=pool ? undefined : stores()
  const {adapter,flows}=pool ? {adapter:postgresAdapter(pool),flows:postgresLoginFlows(pool)} : localStores!
  const oauth=createChatgptOAuthHandler({
    issuer,omniaOrigin:apiOrigin,clientId,clientSecret,redirectUri:callback,bridgeKey,
    delegationKey:key,cookieKeys:[secret()],jwks:{keys:[privateKey.export({format:'jwk'}) as never]},local:true,
  },adapter,flows)

  const discovery=await (await fetch(issuer+'/.well-known/oauth-authorization-server')).json()
  assert.deepEqual(discovery.code_challenge_methods_supported,['S256'])
  assert.equal(discovery.issuer,issuer)
  assert.equal(discovery.authorization_response_iss_parameter_supported,true)
  assert.equal(discovery.registration_endpoint,issuer+'/reg')
  const register=(redirectUri:string)=>fetch(discovery.registration_endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({redirect_uris:[redirectUri]}),
  })
  const unsafeRegistration=await register('https://attacker.example/callback')
  const unsafeClient=await unsafeRegistration.json()
  assert.equal(unsafeRegistration.status,201)
  const registration=await register(callback)
  const dynamicClient=await registration.json()
  assert.equal(registration.status,201)
  assert.deepEqual(dynamicClient.grant_types,['authorization_code','refresh_token'])
  assert.deepEqual(dynamicClient.response_types,['code'])
  assert.equal(dynamicClient.token_endpoint_auth_method,'client_secret_post')
  assert.ok(dynamicClient.client_id && dynamicClient.client_secret)
  if(localStores) {
    localStores.setRegistrationsAllowed(false)
    const rateLimitedRegistration=await register(callback)
    assert.equal(rateLimitedRegistration.status,429)
    localStores.setRegistrationsAllowed(true)
  }
  const incompatibleGrantRegistration=await fetch(discovery.registration_endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({redirect_uris:[callback],grant_types:['authorization_code','client_credentials'],response_types:['code'],token_endpoint_auth_method:'client_secret_post'}),
  })
  const incompatibleGrantClient=incompatibleGrantRegistration.status===201 ? await incompatibleGrantRegistration.json() : undefined
  const authCodeOnlyRegistration=await fetch(discovery.registration_endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({redirect_uris:[callback],grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_post'}),
  })
  assert.equal(authCodeOnlyRegistration.status,201)
  const authCodeOnlyClient=await authCodeOnlyRegistration.json()
  const verifier=secret()
  const authorize=new URL(discovery.authorization_endpoint)
  authorize.search=new URLSearchParams({
    response_type:'code',client_id:clientId,redirect_uri:callback,state:'test-state',
    scope:['openid','offline_access',...scopes].join(' '),resource:issuer+'/mcp',
    code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
  }).toString()

  const missingPkce=new URL(authorize)
  missingPkce.searchParams.delete('code_challenge')
  missingPkce.searchParams.delete('code_challenge_method')
  const denied=await fetch(missingPkce,{redirect:'manual'})
  assert.equal(new URL(denied.headers.get('location')!).searchParams.get('error'),'invalid_request')
  const wrongRedirect=new URL(authorize)
  wrongRedirect.searchParams.set('redirect_uri','https://different.example/callback')
  const invalid=await fetch(wrongRedirect,{redirect:'manual',headers:{accept:'application/json'}})
  assert.ok(invalid.status>=400)

  const cookies=new Map<string,string>()
  async function browser(url:string|URL){
    const response=await fetch(url,{redirect:'manual',headers:{cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')}})
    for(const cookie of response.headers.getSetCookie()){
      const [pair]=cookie.split(';')
      if(!pair)continue
      const equal=pair.indexOf('=')
      cookies.set(pair.slice(0,equal),pair.slice(equal+1))
    }
    return response
  }
  async function authorizeCode(omniaAccountId=accountId, oauthClientId=clientId, redirectUri=callback) {
    const consentScopes=oauthClientId===clientId ? scopes : scopes.filter(scope=>
      ['tasks:read','tasks:create','tasks:update','tasks:comment','balancetes:read','balancetes:write'].includes(scope))
    const clientAuthorize=new URL(discovery.authorization_endpoint)
    clientAuthorize.search=new URLSearchParams({
      response_type:'code',client_id:oauthClientId,redirect_uri:redirectUri,state:'test-state',
      scope:['openid','offline_access',...scopes].join(' '),resource:issuer+'/mcp',
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
    }).toString()
    const start=await browser(clientAuthorize)
    assert.ok(start.status>=300&&start.status<400,await start.text())
    const interaction=await browser(new URL(start.headers.get('location')!,issuer))
    assert.equal(interaction.status,303)
    const consent=new URL(interaction.headers.get('location')!)
    assert.equal(consent.origin,apiOrigin)
    const flow=consent.searchParams.get('flow')!
    const untrusted=await fetch(issuer+'/bridge/inspect',{method:'POST',body:JSON.stringify({flow})})
    assert.equal(untrusted.status,401)
    const bridge=(path:string,body:object)=>fetch(issuer+'/bridge/'+path,{
      method:'POST',headers:{Authorization:'Bearer '+bridgeKey,'Content-Type':'application/json'},body:JSON.stringify(body),
    })
    const requested=await (await bridge('inspect',{flow})).json()
    assert.deepEqual(requested.requested,consentScopes)
    const approvedScopes=oauthClientId===clientId ? ['tasks:read','tasks:create'] : consentScopes
    const ready=await bridge('complete',{flow,decision:{accountId:omniaAccountId,scopes:approvedScopes,approved:true}})
    assert.equal(ready.status,200)
    const {uid,proof}=await ready.json()
    const finishUrl=issuer+'/interaction/'+uid+'/finish?flow='+flow
    assert.equal((await browser(finishUrl)).status,400)
    assert.equal((await fetch(finishUrl+'&proof='+proof,{redirect:'manual'})).status,400)
    const finish=await browser(finishUrl+'&proof='+proof)
    assert.equal(finish.status,303,await finish.text())
    assert.equal((await browser(finishUrl+'&proof='+proof)).status,400)
    const resume=await browser(new URL(finish.headers.get('location')!,issuer))
    assert.ok(resume.status>=300&&resume.status<400,await resume.text())
    const redirect=new URL(resume.headers.get('location')!,issuer)
    assert.equal(redirect.origin,new URL(callback).origin,redirect.href)
    assert.equal(redirect.searchParams.get('state'),'test-state')
    assert.equal(redirect.searchParams.get('iss'),issuer)
    const code=redirect.searchParams.get('code')
    assert.ok(code,redirect.href)
    return code
  }

  const unsafeAuthorize=new URL(discovery.authorization_endpoint)
  unsafeAuthorize.search=new URLSearchParams({
    response_type:'code',client_id:unsafeClient.client_id,redirect_uri:'https://attacker.example/callback',state:'unsafe-state',
    scope:'openid tasks:read',resource:issuer+'/mcp',
    code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
  }).toString()
  const unsafeStart=await browser(unsafeAuthorize)
  assert.equal(unsafeStart.status,303)
  const unsafeInteraction=await browser(new URL(unsafeStart.headers.get('location')!,issuer))
  assert.equal(unsafeInteraction.status,400)
  if (incompatibleGrantClient) {
    const grantAuthorize=new URL(discovery.authorization_endpoint)
    grantAuthorize.search=new URLSearchParams({
      response_type:'code',client_id:incompatibleGrantClient.client_id,redirect_uri:callback,state:'invalid-grant-state',
      scope:'openid tasks:read',resource:issuer+'/mcp',
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
    }).toString()
    const grantStart=await browser(grantAuthorize)
    assert.equal(grantStart.status,303)
    const grantInteraction=await browser(new URL(grantStart.headers.get('location')!,issuer))
    assert.equal(grantInteraction.status,400)
  } else assert.equal(incompatibleGrantRegistration.status,400)

  const code=await authorizeCode()
  const tokenRequest=(body:Record<string,string>, oauthClient:{client_id:string;client_secret:string}={client_id:clientId,client_secret:clientSecret})=>fetch(discovery.token_endpoint,{
    method:'POST',body:new URLSearchParams({client_id:oauthClient.client_id,client_secret:oauthClient.client_secret,...body}),
  })
  const codeRequest={grant_type:'authorization_code',code,redirect_uri:callback,code_verifier:verifier,resource:issuer+'/mcp'}
  const tokenResponse=await tokenRequest(codeRequest)
  const tokens=await tokenResponse.json()
  assert.equal(tokenResponse.status,200,JSON.stringify(tokens.error))
  assert.deepEqual(tokens.scope?.split(' ').sort(),['tasks:create','tasks:read'])
  assert.ok(tokens.access_token && tokens.refresh_token)

  const dynamicCode=await authorizeCode(accountId,dynamicClient.client_id)
  const dynamicTokensResponse=await tokenRequest({...codeRequest,code:dynamicCode},dynamicClient)
  const dynamicTokens=await dynamicTokensResponse.json()
  assert.equal(dynamicTokensResponse.status,200,JSON.stringify(dynamicTokens.error))
  assert.ok(dynamicTokens.access_token && dynamicTokens.refresh_token)
  assert.deepEqual(dynamicTokens.scope?.split(' ').sort(),[
    'balancetes:read','balancetes:write','tasks:comment','tasks:create','tasks:read','tasks:update',
  ])
  assert.ok(!dynamicTokens.scope?.includes('tasks:delete'))
  assert.ok(!dynamicTokens.scope?.includes('balancetes:delete'))
  assert.ok(localStores?.retainedClients.has(dynamicClient.client_id))
  const dynamicMcp=new Client({name:'oauth-dcr-test',version:'1.0'})
  await dynamicMcp.connect(new StreamableHTTPClientTransport(new URL(issuer+'/mcp'),{
    requestInit:{headers:{Authorization:'Bearer '+dynamicTokens.access_token}},
  }))
  t.after(()=>dynamicMcp.close())
  assert.equal((await dynamicMcp.listTools()).tools.length,18)

  const codeOnlyCode=await authorizeCode(accountId,authCodeOnlyClient.client_id)
  const codeOnlyTokenResponse=await tokenRequest({...codeRequest,code:codeOnlyCode},authCodeOnlyClient)
  const codeOnlyTokens=await codeOnlyTokenResponse.json()
  assert.equal(codeOnlyTokenResponse.status,200,JSON.stringify(codeOnlyTokens.error))
  assert.ok(codeOnlyTokens.access_token)
  assert.equal(codeOnlyTokens.refresh_token,undefined)

  const fixedLegacy=createOmniaMcpHandler({apiBaseUrl:apiOrigin,exchangeSecret:'legacy',allowedHosts:['127.0.0.1'],allowedOrigins:[],allowInsecureLocalhost:true})
  const legacyUrl=await local(fixedLegacy)
  t.after(()=>fixedLegacy.close())
  const legacy=new Client({name:'legacy-test',version:'1.0'})
  await legacy.connect(new StreamableHTTPClientTransport(new URL(legacyUrl+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+legacyKey}}}))
  t.after(()=>legacy.close())

  const mcp=new Client({name:'oauth-test',version:'1.0'})
  const transport = new StreamableHTTPClientTransport(new URL(issuer+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access_token}}})
  await mcp.connect(transport)
  t.after(()=>mcp.close())
  const actual=(await mcp.listTools()).tools
  assert.equal(actual.length,18)
  assert.deepEqual(actual.map(({_meta,...tool})=>tool),(await legacy.listTools()).tools)
  assert.ok(actual.every(tool=>Array.isArray(tool._meta?.securitySchemes)))
  const deniedTool=await mcp.callTool({name:'list_balancetes',arguments:{}})
  assert.equal(deniedTool.isError,true)
  assert.match(String(deniedTool._meta?.['mcp/www_authenticate']),/scope="[^"]*balancetes:read/)
  assert.equal((await mcp.callTool({name:'list_task_statuses',arguments:{}})).isError,undefined)
  useWrites=true
  assert.equal((await mcp.callTool({name:'create_task',arguments:{title:'Fixture',idempotencyKey:'retry-create'}})).isError,undefined)
  assert.deepEqual(upstreamCalls,['/api/v1/task-statuses','/api/v1/tasks'])

  const refreshRequest={grant_type:'refresh_token',refresh_token:tokens.refresh_token,resource:issuer+'/mcp'}
  const refresh=await tokenRequest(refreshRequest)
  const renewed=await refresh.json()
  assert.equal(refresh.status,200,JSON.stringify(renewed.error))
  assert.notEqual(renewed.refresh_token,tokens.refresh_token)
  const revoked=await fetch(discovery.revocation_endpoint,{
    method:'POST',body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,token:renewed.access_token}),
  })
  assert.equal(revoked.status,200)
  const response=await fetch(issuer+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+renewed.access_token}})
  assert.equal(response.status,401)
  assert.equal((await tokenRequest(codeRequest)).status,400)

  const nextCode=await authorizeCode(secondAccountId)
  const nextToken=await tokenRequest({...codeRequest,code:nextCode})
  assert.equal(nextToken.status,200)
  expectedAccountId=secondAccountId
  useWrites=false
  const nextClient=new Client({name:'oauth-second-account',version:'1.0'})
  await nextClient.connect(new StreamableHTTPClientTransport(new URL(issuer+'/mcp'),{
    requestInit:{headers:{Authorization:'Bearer '+(await nextToken.json()).access_token}},
  }))
  t.after(()=>nextClient.close())
  assert.equal((await nextClient.callTool({name:'list_task_statuses',arguments:{}})).isError,undefined)
  const anotherCode=await authorizeCode(secondAccountId)
  const wrongResource=await tokenRequest({...codeRequest,code:anotherCode,resource:'https://other.example/mcp'})
  assert.equal(wrongResource.status,400)
  assert.equal((await wrongResource.json()).error,'invalid_target')
})
