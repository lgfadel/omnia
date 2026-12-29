import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks=vi.hoisted(()=>({getUser:vi.fn(),rpc:vi.fn(),fetch:vi.fn()}))
vi.mock('@supabase/ssr',()=>({createServerClient:()=>({auth:{getUser:mocks.getUser}})}))
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({rpc:mocks.rpc})}))
vi.mock('next/headers',()=>({cookies:async()=>({getAll:()=>[],set:()=>{}})}))

import { GET, POST } from '@/app/api/mcp-chatgpt/consent/route'

const omnia='https://omnia.example'
const issuer='https://mcp.example'
const flow='a'.repeat(43)
const url=omnia+'/api/mcp-chatgpt/consent?flow='+flow
const user={id:'11111111-1111-4111-8111-111111111111',email:'person@example.test'}

beforeEach(()=>{
  vi.resetAllMocks()
  vi.stubEnv('OMNIA_CHATGPT_MCP_ENABLED','true')
  vi.stubEnv('OMNIA_CHATGPT_CONSENT_ORIGIN',omnia)
  vi.stubEnv('OMNIA_CHATGPT_ISSUER',issuer)
  vi.stubEnv('OMNIA_CHATGPT_BRIDGE_KEY',Buffer.alloc(32,42).toString('base64url'))
  vi.stubGlobal('fetch',mocks.fetch)
  mocks.getUser.mockResolvedValue({data:{user},error:null})
  mocks.rpc.mockResolvedValue({data:['tasks:read'],error:null})
  mocks.fetch.mockImplementation(async (route:string)=>{
    if (route.endsWith('/inspect')) return Response.json({requested:['tasks:read','tasks:delete']})
    return Response.json({uid:'x'.repeat(24),proof:'b'.repeat(43)})
  })
})
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()})

function approve(snapshot:string,origin=omnia){
  return POST(new Request(url,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({decision:'approve',consent:snapshot}).toString()}))
}

it('displays the verified account and consents only to the displayed authorized scopes',async()=>{
  const page=await GET(new Request(url))
  const html=await page.text()
  expect(page.status).toBe(200)
  expect(html).toContain(user.email)
  expect(html).not.toContain('Excluir tarefas')
  const snapshot=html.match(/name="consent" value="([^"]+)"/)?.[1]
  expect(snapshot).toBeTruthy()
  const response=await approve(snapshot!)
  expect(response.status).toBe(200)
  expect(response.headers.get('Content-Security-Policy')).toContain("form-action 'self'")
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  const continuation = `${issuer}/interaction/${'x'.repeat(24)}/finish?flow=${flow}&amp;proof=${'b'.repeat(43)}`
  expect(await response.text()).toContain(`<a href="${continuation}">Voltar ao ChatGPT</a>`)
  expect(mocks.fetch.mock.calls.at(-1)?.[1].body).toEqual(JSON.stringify({
    flow,decision:{accountId:user.id,scopes:['tasks:read'],approved:true},
  }))
})

it('requires a fresh display after account or scope changes and rejects cross-site approval',async()=>{
  const page=await GET(new Request(url))
  const snapshot=(await page.text()).match(/name="consent" value="([^"]+)"/)?.[1]
  expect(snapshot).toBeTruthy()
  expect((await approve(snapshot!,'https://elsewhere.example')).status).toBe(403)
  mocks.getUser.mockResolvedValue({data:{user:{id:'22222222-2222-4222-8222-222222222222'}},error:null})
  expect((await approve(snapshot!)).status).toBe(409)
  mocks.getUser.mockResolvedValue({data:{user},error:null})
  mocks.rpc.mockResolvedValue({data:['tasks:read','tasks:delete'],error:null})
  expect((await approve(snapshot!)).status).toBe(409)
  expect(mocks.fetch.mock.calls.some(([route])=>route.endsWith('/complete'))).toBe(false)
})
