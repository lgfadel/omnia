import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { jwtVerify, SignJWT } from 'jose'
import { z } from 'zod'
import { taskScopeSchema } from '@/lib/tasksApiContracts'

const consentPath = '/api/mcp-chatgpt/consent'
const flowSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const requestedSchema = z.object({requested:z.array(taskScopeSchema).max(8)})
const completedSchema = z.object({uid:z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),proof:flowSchema})
type Scope = z.infer<typeof taskScopeSchema>
const labels:Record<Scope,string> = {
  'tasks:read':'Consultar tarefas, comentários e catálogos de tarefas',
  'tasks:create':'Criar tarefas',
  'tasks:update':'Editar tarefas',
  'tasks:comment':'Criar, editar e excluir comentários conforme as regras do Omnia',
  'tasks:delete':'Excluir tarefas permanentemente',
  'balancetes:read':'Consultar balancetes e condomínios',
  'balancetes:write':'Registrar e editar balancetes',
  'balancetes:delete':'Excluir balancetes permanentemente',
}

function origin(value:string|undefined):string {
  const url = new URL(value ?? '')
  if (url.origin!==value || url.protocol!=='https:') throw new Error('Invalid origin')
  return url.origin
}

function config() {
  if (process.env.OMNIA_CHATGPT_MCP_ENABLED !== 'true') return
  const key = process.env.OMNIA_CHATGPT_BRIDGE_KEY
  if (!key || !flowSchema.safeParse(key).success) throw new Error('Invalid bridge configuration')
  return {
    key, omnia:origin(process.env.OMNIA_CHATGPT_CONSENT_ORIGIN), issuer:origin(process.env.OMNIA_CHATGPT_ISSUER),
  }
}

const pageHeaders = {
  'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
}

function escapeHtml(text:string) {
  const entities:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
  return text.replace(/[&<>"']/g,char=>entities[char])
}

function html(content:string,status=200) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Omnia e ChatGPT</title><style>body{font:16px/1.55 system-ui;color:#1a2436;margin:2rem auto;padding:0 1rem;max-width:37rem}
  button{font:inherit;padding:.55rem .9rem;margin:.25rem;border:1px solid #35486d;border-radius:.4rem;background:#fff;color:#203b68;cursor:pointer}
  button[value=approve]{background:#203b68;color:#fff} ul{padding-left:1.3rem}</style><main>${content}</main></html>`,
  {status,headers:{...pageHeaders,'Content-Type':'text/html; charset=utf-8'}})
}

function redirect(url:string) {
  return new Response(null,{status:303,headers:{...pageHeaders,Location:url}})
}

function isSameOriginConsentPost(request:Request, expectedOrigin:string) {
  const requestOrigin=request.headers.get('origin')
  if (requestOrigin===expectedOrigin) return true
  // ChatGPT's Chrome authorization flow can submit from an opaque-origin window.
  // Accept that only for a user-initiated, same-origin top-level navigation; the
  // signed, account-bound consent snapshot below remains the CSRF protection.
  return requestOrigin==='null'
    && request.headers.get('sec-fetch-site')==='same-origin'
    && request.headers.get('sec-fetch-mode')==='navigate'
    && request.headers.get('sec-fetch-dest')==='document'
    && request.headers.get('sec-fetch-user')==='?1'
}

async function currentUser() {
  const jar=await cookies()
  const client=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    cookies:{getAll:()=>jar.getAll(),setAll:values=>values.forEach(({name,value,options})=>jar.set(name,value,options))},
  })
  const {data,error}=await client.auth.getUser()
  return error ? null : data.user
}

async function eligibleScopes(id:string):Promise<Scope[]> {
  const client=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  })
  const result=await client.rpc('chatgpt_mcp_account_scopes',{p_auth_user_id:id})
  if (result.error) throw new Error('Unable to verify Omnia permissions')
  return z.array(taskScopeSchema).parse(result.data)
}

async function callBridge<T>(settings:NonNullable<ReturnType<typeof config>>, action:'inspect'|'complete', body:object, schema:z.ZodType<T>) {
  const result=await fetch(`${settings.issuer}/bridge/${action}`,{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000),
    headers:{Authorization:'Bearer '+settings.key,'Content-Type':'application/json'},body:JSON.stringify(body),
  })
  if (result.status===404 || result.status===400) return
  if (!result.ok) throw new Error('OAuth bridge unavailable')
  return schema.parse(await result.json())
}

async function consent(request:Request, submit:boolean) {
  try {
    const settings=config()
    if (!settings) return html('<h1>Integração indisponível</h1>',404)
    const url=new URL(request.url)
    if (url.origin!==settings.omnia || (submit && !isSameOriginConsentPost(request,settings.omnia))) {
      return html('<h1>Solicitação inválida</h1>',403)
    }
    const flow=flowSchema.safeParse(url.searchParams.get('flow'))
    if (!flow.success) return html('<h1>Solicitação inválida</h1>',400)

    const user=await currentUser()
    if (!user && !submit) {
      return redirect(settings.omnia+'/auth?next='+encodeURIComponent(consentPath+'?flow='+flow.data))
    }
    if (!user) return html('<h1>Sessão expirada</h1><p>Reinicie a conexão pelo ChatGPT.</p>',401)
    const interaction=await callBridge(settings,'inspect',{flow:flow.data},requestedSchema)
    if (!interaction) return html('<h1>Solicitação expirada</h1><p>Reinicie a conexão pelo ChatGPT.</p>',400)
    const eligible=await eligibleScopes(user.id)
    const scopes=[...new Set(interaction.requested.filter(scope=>eligible.includes(scope)))].sort()
    const signingKey={kty:'oct',k:settings.key}
    const typ='omnia-chatgpt-consent+jwt'
    const audience='urn:omnia:chatgpt:consent'
    const formUrl=consentPath+'?flow='+flow.data
    if (!submit) {
      const signed=await new SignJWT({flow:flow.data,scopes})
        .setProtectedHeader({alg:'HS256',typ}).setAudience(audience).setSubject(user.id)
        .setIssuedAt().setExpirationTime('5m').sign(signingKey)
      return html(`<h1>Conectar Omnia ao ChatGPT</h1>
        <p>Conta Omnia <strong>${escapeHtml(user.email ?? user.id)}</strong></p>
        <p>Ao autorizar, você mantém a conexão ativa mesmo após fechar esta página.</p>
        ${scopes.length ? '<ul>'+scopes.map(scope=>'<li>'+labels[scope]+'</li>').join('')+'</ul>' : '<p>Sua conta não tem acesso aos módulos solicitados.</p>'}
        <form method="post" action="${formUrl}">
        <input type="hidden" name="consent" value="${signed}">
        ${scopes.length ? '<button name="decision" value="approve">Autorizar</button>' : ''}
        <button name="decision" value="deny">Cancelar</button>
        </form>`)
    }
    if (request.headers.get('content-type')!=='application/x-www-form-urlencoded') return html('<h1>Solicitação inválida</h1>',400)
    // Bound the form before parsing; it contains a decision and a signed consent snapshot.
    const reader=request.body?.getReader()
    let text=''
    if (!reader) return html('<h1>Solicitação inválida</h1>',400)
    for (;;) {
      const chunk=await reader.read()
      if (chunk.done) break
      if (text.length+chunk.value.length>2048) {
        await reader.cancel()
        return html('<h1>Solicitação inválida</h1>',400)
      }
      text+=Buffer.from(chunk.value).toString('utf8')
    }
    const fields=new URLSearchParams(text)
    const decision=fields.get('decision')
    const signed=fields.get('consent')
    if (fields.size!==2 || !signed || (decision!=='approve' && decision!=='deny')) {
      return html('<h1>Solicitação inválida</h1>',400)
    }
    const verified=await jwtVerify(signed,signingKey,{algorithms:['HS256'],typ,audience,
      subject:user.id,maxTokenAge:300,requiredClaims:['sub','exp','iat'],
    }).catch(()=>undefined)
    if (!verified || verified.payload.flow!==flow.data || JSON.stringify(verified.payload.scopes)!==JSON.stringify(scopes)) {
      return html(`<h1>Revise as permissões</h1><p>Confira a conta Omnia e as permissões atuais antes de continuar.</p><a href="${formUrl}">Reabrir autorização</a>`,409)
    }
    const approved=decision==='approve' && scopes.length>0
    const completed=await callBridge(settings,'complete',{
      flow:flow.data,decision:{accountId:user.id,scopes:approved?scopes:[],approved},
    },completedSchema)
    if (!completed) return html('<h1>Solicitação expirada</h1><p>Reinicie a conexão pelo ChatGPT.</p>',400)
    const finishUrl = new URL(`/interaction/${completed.uid}/finish`, settings.issuer)
    finishUrl.searchParams.set('flow', flow.data)
    finishUrl.searchParams.set('proof', completed.proof)
    // Chrome applies form-action to the redirects of a form submission.
    // A link starts a separate navigation to the OAuth issuer.
    const heading = approved ? 'Acesso autorizado' : 'Acesso recusado'
    return html(`<h1>${heading}</h1><p><a href="${escapeHtml(finishUrl.href)}">Voltar ao ChatGPT</a></p>`)
  } catch {
    return html('<h1>Integração indisponível</h1><p>Tente novamente pelo ChatGPT.</p>',503)
  }
}

export const GET=(request:Request)=>consent(request,false)
export const POST=(request:Request)=>consent(request,true)
