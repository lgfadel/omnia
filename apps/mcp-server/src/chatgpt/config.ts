import { X509Certificate } from 'node:crypto'
import { z } from 'zod/v4'
import type { OAuthConfig } from './oauth.js'

const randomKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const origin = z.string().refine(value=>{
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value
  } catch {return false}
})
const settings = z.object({
  issuer:origin,
  omniaOrigin:origin,
  clientId:z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  clientSecret:randomKey,
  redirectUri:z.string().regex(/^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/),
  bridgeKey:randomKey,
  delegationKey:randomKey,
  cookieKeys:z.array(randomKey).min(1),
  dbUrl:z.string().regex(/^postgres(?:ql)?:\/\//),
})

export function loadChatgptConfig(env:NodeJS.ProcessEnv): (OAuthConfig & {dbUrl:string;dbCa?:string}) | undefined {
  if (env.OMNIA_CHATGPT_MCP_ENABLED !== 'true') return
  const values = settings.parse({
    issuer:env.OMNIA_CHATGPT_ISSUER, omniaOrigin:env.OMNIA_API_BASE_URL,
    clientId:env.OMNIA_CHATGPT_CLIENT_ID, clientSecret:env.OMNIA_CHATGPT_CLIENT_SECRET,
    redirectUri:env.OMNIA_CHATGPT_REDIRECT_URI, bridgeKey:env.OMNIA_CHATGPT_BRIDGE_KEY,
    delegationKey:env.OMNIA_CHATGPT_DELEGATION_KEY,
    cookieKeys:env.OMNIA_CHATGPT_COOKIE_KEYS?.split(','),
    dbUrl:env.OMNIA_CHATGPT_DATABASE_URL,
  })
  if (values.issuer === values.omniaOrigin || values.bridgeKey === values.delegationKey) throw new Error('OAuth configuration is not isolated')
  const jwks = JSON.parse(env.OMNIA_CHATGPT_JWKS ?? '{}')
  if (!Array.isArray(jwks.keys) || !jwks.keys.some((key:Record<string,unknown>)=>key?.kty==='RSA' && typeof key.d==='string')) {
    throw new Error('OAuth signing key is missing')
  }
  const dbCa=env.OMNIA_CHATGPT_DATABASE_CA_PEM
  if (dbCa && !new X509Certificate(dbCa).ca) throw new Error('Database trust anchor must be a CA certificate')
  return {...values,jwks,dbCa}
}
