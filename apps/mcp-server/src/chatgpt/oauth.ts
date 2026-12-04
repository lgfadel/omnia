import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { SignJWT } from 'jose'
import Provider, { errors, type Configuration } from 'oidc-provider'
import { z } from 'zod/v4'
import { createResourceClient } from '../api.js'
import { createChatgptMcpFetchHandler, resourceMetadataPath, scopes } from './mcp.js'
import type { LoginFlows } from './storage.js'

export type OAuthConfig = {
  issuer: string
  omniaOrigin: string
  clientId: string
  clientSecret: string
  redirectUri: string
  bridgeKey: string
  delegationKey: string
  cookieKeys: string[]
  jwks: NonNullable<Configuration['jwks']>
  local?: boolean
}

const flowSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const uidSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/)
const scopeSchema = z.enum(scopes)
const dcrScopes = new Set(['tasks:read','tasks:create','tasks:update','tasks:comment','balancetes:read','balancetes:write'])
const identitySchema = z.object({accountId:z.uuid(),scopes:z.array(scopeSchema).min(1).max(scopes.length)})
const bridgeBody = z.object({
  flow:flowSchema,
  decision:identitySchema.extend({scopes:z.array(scopeSchema).max(scopes.length),approved:z.boolean()}).optional(),
}).strict()

function send(response:ServerResponse, status:number, data?:unknown) {
  response.statusCode = status
  response.setHeader('Cache-Control','no-store')
  response.setHeader('Referrer-Policy','no-referrer')
  if (data !== undefined) response.setHeader('Content-Type','application/json')
  response.end(data === undefined ? undefined : JSON.stringify(data))
}

function redirect(response:ServerResponse, location:string) {
  response.setHeader('Location',location)
  send(response,303)
}

async function readJson(request:IncomingMessage) {
  const chunks:Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk)
    size += buffer.length
    if (size > 4096) throw new Error('Body too large')
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as unknown
}

function authorizedBridge(header:string|undefined, key:string) {
  const supplied=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(header ?? '')?.[1]
  return supplied && timingSafeEqual(Buffer.from(supplied),Buffer.from(key))
}

type ChatgptOAuthAdapter = NonNullable<Configuration['adapter']> & {
  allowRegistration?:()=>Promise<boolean>
  retainClient?:(clientId:string)=>Promise<void>
}

export function createChatgptOAuthHandler(config:OAuthConfig, adapter:ChatgptOAuthAdapter, flows:LoginFlows) {
  const resource = config.issuer + '/mcp'
  const issuerUrl = new URL(config.issuer)
  const sessionCookie = config.local ? 'omnia-oauth-session' : '__Host-omnia-oauth-session'
  const sessionCookies = [sessionCookie,sessionCookie+'.sig']
  const provider = new Provider(config.issuer,{
    adapter, jwks:config.jwks,
    clients:[{
      client_id:config.clientId, client_secret:config.clientSecret, redirect_uris:[config.redirectUri],
      grant_types:['authorization_code','refresh_token'], response_types:['code'],
      token_endpoint_auth_method:'client_secret_post',
    }],
    clientDefaults:{
      grant_types:['authorization_code','refresh_token'], response_types:['code'],
      token_endpoint_auth_method:'client_secret_post',
    },
    cookies:{keys:config.cookieKeys,names:{session:sessionCookie},short:{sameSite:'lax',httpOnly:true,secure:!config.local},long:{sameSite:'lax',httpOnly:true,secure:!config.local}},
    responseTypes:['code'],
    clientAuthMethods:['client_secret_post'],
    pkce:{required:()=>true},
    features:{
      devInteractions:{enabled:false}, userinfo:{enabled:false},
      registration:{enabled:true,initialAccessToken:false,issueRegistrationAccessToken:false},
      revocation:{enabled:true,allowedPolicy:(_ctx,client,token)=>client.clientId===token.clientId},
      resourceIndicators:{
        enabled:true, defaultResource:()=>resource, useGrantedResource:()=>true,
        getResourceServerInfo(_ctx,indicator) {
          if (indicator !== resource) throw new errors.InvalidTarget()
          return {audience:resource,scope:scopes.join(' '),accessTokenFormat:'opaque',accessTokenTTL:600}
        },
      },
    },
    ttl:{AccessToken:600, AuthorizationCode:90, IdToken:600, Interaction:600, Session:28800, Grant:2592000, RefreshToken:2592000},
    // The Omnia consent screen explicitly authorizes a lasting connection for a valid ChatGPT client.
    issueRefreshToken:(_ctx,client)=>client.redirectUris?.length===1
      && client.redirectUris?.[0]===config.redirectUri && client.clientAuthMethod==='client_secret_post'
      && client.grantTypeAllowed('refresh_token'),
    expiresWithSession:()=>false,
    rotateRefreshToken:()=>true,
    renderError(ctx) {
      ctx.type='text/plain'
      ctx.set('Cache-Control','no-store')
      ctx.body='Não foi possível autorizar a conexão. Reinicie pelo ChatGPT.'
    },
    findAccount:(_ctx,sub)=>({accountId:sub,claims:()=>({sub})}),
    interactions:{url:(_ctx,interaction)=>'/interaction/' + interaction.uid},
  })
  const allowedChatgptClient=(client:Awaited<ReturnType<typeof provider.Client.find>>) => {
    if (!client) return false
    const redirects=client.redirectUris ?? []
    const grants=client.grantTypes ?? []
    const responseTypes=client.responseTypes ?? []
    return redirects.length===1 && redirects[0]===config.redirectUri
      && grants.includes('authorization_code')
      && grants.every(grant=>grant==='authorization_code'||grant==='refresh_token')
      && responseTypes.length===1 && responseTypes[0]==='code'
      && client.clientAuthMethod==='client_secret_post'
  }
  // The entry point checks Host before enabling the trusted Vercel HTTPS scheme.
  provider.proxy = !config.local
  const resourceClient = createResourceClient({apiBaseUrl:config.omniaOrigin,allowInsecureLocalhost:config.local})
  const fetchMcp = createChatgptMcpFetchHandler({
    issuer:config.issuer,
    async verifyAccess(bearer) {
      const token = await provider.AccessToken.find(bearer)
      if (!token || !token.exp || typeof token.aud !== 'string' || !token.clientId || !token.grantId
          || !await provider.Grant.find(token.grantId)) return
      const client=await provider.Client.find(token.clientId)
      if (!client || !allowedChatgptClient(client)) return
      await adapter.retainClient?.(client.clientId)
      return {accountId:token.accountId,clientId:token.clientId,audience:token.aud,
        scopes:[...token.scopes],expiresAt:token.exp}
    },
    async resource(path,method,identity,options) {
      const {accountId,scopes:allowed}=identitySchema.parse(JSON.parse(identity))
      const assertion=await new SignJWT({scopes:allowed})
        .setProtectedHeader({alg:'HS256',typ:'omnia-chatgpt+jwt'})
        .setIssuer(config.issuer).setAudience('urn:omnia:api:chatgpt-mcp').setSubject(accountId)
        .setIssuedAt().setExpirationTime('30s').sign({kty:'oct',k:config.delegationKey})
      return resourceClient(path,method,'omnia_chatgpt_'+assertion,options)
    },
  })
  const mcp = toNodeHandler({fetch: request => {
    // Convert the internal HTTP hop to the already validated canonical external origin.
    const url=new URL(request.url)
    return fetchMcp(new Request(config.issuer + url.pathname + url.search,request))
  }}, {maxRequestBodySize:65536})
  const oauth = provider.callback()
  const redirectAllowedPaths = new Set(['/.well-known/openid-configuration','/auth','/token','/jwks','/reg','/token/revocation'])

  return async (req:IncomingMessage,res:ServerResponse) => {
    try {
      if (req.headers.host !== issuerUrl.host || !req.url?.startsWith('/') || req.url.startsWith('//')) return send(res,403)
      const url = new URL(req.url,config.issuer)
      if (url.origin !== config.issuer) return send(res,403)
      if (!config.local) {
        req.headers['x-forwarded-proto']='https'
        req.headers['x-forwarded-host']=issuerUrl.host
      }
      if (url.pathname === '/mcp' || url.pathname === resourceMetadataPath) return await mcp(req,res)

      if (url.pathname === '/bridge/inspect' || url.pathname === '/bridge/complete') {
        if (req.method !== 'POST' || !authorizedBridge(req.headers.authorization,config.bridgeKey)) return send(res,401)
        const parsed = bridgeBody.safeParse(await readJson(req))
        if (!parsed.success) return send(res,400)
        const {flow,decision} = parsed.data
        if (url.pathname === '/bridge/inspect' && !decision) {
          const current = await flows.inspect(flow)
          return current ? send(res,200,{requested:current.requested}) : send(res,404)
        }
        if (!decision) return send(res,400)
        const current = await flows.inspect(flow)
        if (!current || decision.scopes.some(scope=>!current.requested.includes(scope))) return send(res,400)
        const completed = await flows.complete(flow,decision)
        return completed ? send(res,200,completed) : send(res,404)
      }

      const path = /^\/interaction\/([^/]+)(\/finish)?$/.exec(url.pathname)
      if (path && req.method === 'GET') {
        const uid = path[1]
        const interaction = await provider.interactionDetails(req,res).catch(()=>undefined)
        const client=interaction ? await provider.Client.find(String(interaction.params.client_id)) : undefined
        if (!uidSchema.safeParse(uid).success || !interaction || interaction.uid !== uid || !client
            || interaction.params.redirect_uri!==config.redirectUri
            || !allowedChatgptClient(client)) return send(res,400)
        const requested = String(interaction.params.scope ?? '').split(' ').filter(scope=>scopeSchema.safeParse(scope).success)
        if (!path[2]) {
          const consentScopes = client.clientId===config.clientId
            ? requested
            : requested.filter(scope=>dcrScopes.has(scope))
          const flow = await flows.start(interaction.uid,consentScopes)
          return redirect(res,config.omniaOrigin + '/api/mcp-chatgpt/consent?flow=' + flow)
        }
        const flow = flowSchema.safeParse(url.searchParams.get('flow'))
        const proof = flowSchema.safeParse(url.searchParams.get('proof'))
        const decision = flow.success && proof.success ? await flows.take(flow.data,interaction.uid,proof.data) : undefined
        if (!decision) return send(res,400)
        if (!decision.approved || !decision.scopes.length) {
          return await provider.interactionFinished(req,res,{error:'access_denied'},{mergeWithLastSubmission:false})
        }
        if (interaction.session?.accountId && interaction.session.accountId !== decision.accountId) {
          return await provider.interactionFinished(req,res,{error:'account_selection_required'},{mergeWithLastSubmission:false})
        }
        const grant = new provider.Grant({clientId:client.clientId,accountId:decision.accountId})
        grant.addResourceScope(resource,decision.scopes)
        const declined = requested.filter(scope=>!decision.scopes.includes(scope))
        if (declined.length) grant.rejectResourceScope(resource,declined)
        const oidcScopes = String(interaction.params.scope ?? '').split(' ').filter(scope=>scope==='openid'||scope==='offline_access')
        grant.addOIDCScope(oidcScopes)
        const grantId=await grant.save()
        await adapter.retainClient?.(client.clientId)
        res.setHeader('Referrer-Policy','no-referrer')
        return await provider.interactionFinished(req,res,{
          login:{accountId:decision.accountId,remember:false}, consent:{grantId},
        },{mergeWithLastSubmission:false})
      }

      if (url.pathname === '/.well-known/oauth-authorization-server' && req.method === 'GET') {
        req.url = '/.well-known/openid-configuration'
        return oauth(req,res)
      }
      if (url.pathname==='/reg' && req.method==='POST' && adapter.allowRegistration
          && !await adapter.allowRegistration()) {
        res.setHeader('Retry-After','3600')
        return send(res,429,{error:'registration_rate_limited'})
      }
      if (redirectAllowedPaths.has(url.pathname) || /^\/auth\/[^/]+$/.test(url.pathname)) {
        res.setHeader('Referrer-Policy','no-referrer')
        if (url.pathname==='/auth') {
          // A fresh ChatGPT connection must go through the current Omnia session, even
          // when this browser previously authorized another account. Existing grants stay valid.
          req.headers.cookie=(req.headers.cookie ?? '').split(';').filter(entry=>{
            const name=entry.split('=',1)[0]?.trim() ?? ''
            return !sessionCookies.includes(name)
          }).join(';')
          res.setHeader('Set-Cookie',sessionCookies.map(name=>
            `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${config.local?'':'; Secure'}`,
          ))
        }
        return oauth(req,res)
      }
      return send(res,404)
    } catch {
      if (!res.headersSent) send(res,503,{error:'temporarily_unavailable'})
      else res.end()
    }
  }
}
