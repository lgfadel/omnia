import { createMcpHandler } from '@modelcontextprotocol/server'
import type { createResourceClient } from '../api.js'
import { createServerFactory } from '../server.js'

export const scopes = [
  'tasks:read', 'tasks:create', 'tasks:update', 'tasks:comment', 'tasks:delete',
  'balancetes:read', 'balancetes:write', 'balancetes:delete',
] as const
export const resourceMetadataPath = '/.well-known/oauth-protected-resource/mcp'

type Access = {
  accountId: string
  clientId: string
  audience?: string
  scopes: string[]
  expiresAt: number
}

export function createChatgptMcpFetchHandler(config: {
  issuer: string
  clientId?: string
  verifyAccess: (token: string) => Promise<Access | undefined>
  resource: ReturnType<typeof createResourceClient>
}) {
  const resource = config.issuer + '/mcp'
  const challenge = `Bearer resource_metadata="${config.issuer}${resourceMetadataPath}", scope="${scopes.join(' ')}"`
  const transport = createMcpHandler(createServerFactory(config,{metadataUrl:config.issuer+resourceMetadataPath,scopes}), {maxRequestBodySize:65536})
  return async (request: Request) => {
    const url = new URL(request.url)
    const headers = {'Cache-Control':'no-store'}
    if (url.origin !== config.issuer) return new Response(null,{status:403,headers})
    if (url.pathname === resourceMetadataPath && request.method === 'GET') {
      return Response.json({
        resource, authorization_servers:[config.issuer], scopes_supported:scopes,
        bearer_methods_supported:['header'], resource_name:'Omnia',
      }, {headers})
    }
    if (url.pathname !== '/mcp') return new Response(null,{status:404,headers})
    const origin = request.headers.get('origin')
    if (origin && origin !== config.issuer) return new Response(null,{status:403,headers})

    const bearer = /^Bearer ([A-Za-z0-9_-]{20,256})$/i.exec(request.headers.get('authorization') ?? '')?.[1]
    try {
      const access = bearer && !bearer.startsWith('omnia_') ? await config.verifyAccess(bearer) : undefined
      if (!access || access.expiresAt <= Date.now()/1000 || access.audience !== resource
          || (config.clientId && access.clientId !== config.clientId) || !access.scopes.length) {
        return Response.json({error:'invalid_token'},{status:401,headers:{...headers,'WWW-Authenticate':challenge}})
      }
      // The upstream request adapter signs this verified identity. The incoming OAuth token stays in the MCP service.
      const identity = JSON.stringify({accountId:access.accountId,scopes:access.scopes})
      return await transport.fetch(request,{
        authInfo:{token:identity,clientId:access.clientId,scopes:access.scopes,expiresAt:access.expiresAt},
      })
    } catch {
      return Response.json({error:'temporarily_unavailable'},{status:503,headers})
    }
  }
}
