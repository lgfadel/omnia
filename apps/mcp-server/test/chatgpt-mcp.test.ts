import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatgptMcpFetchHandler } from '../src/chatgpt/mcp.js'

const issuer = 'https://mcp.example'
const accountId = '11111111-1111-4111-8111-111111111111'

test('publishes resource metadata and challenges without invoking the API', async () => {
  const handler = createChatgptMcpFetchHandler({
    issuer, clientId: 'chatgpt', verifyAccess: async () => undefined,
    resource: async () => assert.fail('must not invoke the API'),
  })
  const denied = await handler(new Request(issuer + '/mcp', {method:'POST'}))
  assert.equal(denied.status, 401)
  assert.match(denied.headers.get('www-authenticate') ?? '', /resource_metadata="https:\/\/mcp.example\/\.well-known\/oauth-protected-resource\/mcp"/)
  const metadata = await handler(new Request(issuer + '/.well-known/oauth-protected-resource/mcp'))
  assert.equal(metadata.status, 200)
  assert.equal((await metadata.json()).resource, issuer + '/mcp')
})

test('checks the audience and client of every OAuth token', async () => {
  const handler = createChatgptMcpFetchHandler({
    issuer, clientId:'chatgpt',
    verifyAccess: async token => ({accountId, clientId:token === 'client' ? 'other' : 'chatgpt',
      audience:token === 'audience' ? issuer : issuer + '/mcp', scopes:['tasks:read'],
      expiresAt: Math.floor(Date.now()/1000) + 60}),
    resource: async () => assert.fail('must not invoke the API'),
  })
  for (const token of ['client', 'audience', 'omnia_mcp_' + 'x'.repeat(43)]) {
    const response = await handler(new Request(issuer + '/mcp', {method:'POST',headers:{Authorization:'Bearer ' + token}}))
    assert.equal(response.status, 401)
  }
})
