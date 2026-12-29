import { beforeEach, expect, it, vi } from 'vitest'
import { SignJWT } from 'jose'
import { createTasksApiHandler, type TasksApiConfig } from '../tasksApiService'

const accountId = '11111111-1111-4111-8111-111111111111'
const issuer = 'https://omnia-mcp-chatgpt.example'
const key = Buffer.alloc(32, 42)
const config: TasksApiConfig = {
  readEnabled: true, writeEnabled: true, chatgptEnabled: true,
  chatgptIssuer: issuer, chatgptDelegationKey: key.toString('base64url'),
}
const dispatch = vi.fn().mockResolvedValue({status: 200, data: []})
const verifyBrowser = vi.fn()
const handle = createTasksApiHandler({config: () => config, dispatch, verifyBrowser})

async function bearer(scopes: string[], audience = 'urn:omnia:api:chatgpt-mcp') {
  return 'omnia_chatgpt_' + await new SignJWT({scopes})
    .setProtectedHeader({alg: 'HS256', typ: 'omnia-chatgpt+jwt'})
    .setSubject(accountId).setIssuer(issuer).setAudience(audience)
    .setIssuedAt().setExpirationTime('30s').sign({kty:'oct',k:key.toString('base64url')})
}

function request(token: string, method = 'GET') {
  return new Request('https://omnia.example/api/v1/tasks', {
    method, headers: {Authorization: 'Bearer ' + token},
  })
}

beforeEach(() => {
  config.chatgptEnabled = true
  config.writeEnabled = true
  dispatch.mockClear()
  verifyBrowser.mockClear()
})

it('dispatches with a verified OAuth identity and its delegated scopes', async () => {
  const response = await handle(request(await bearer(['tasks:read'])), 'statuses.list')
  expect(response.status).toBe(200)
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
    p_auth_user_id: accountId, p_token_digest: null, p_chatgpt_scopes: ['tasks:read'],
  }))
  expect(verifyBrowser).not.toHaveBeenCalled()
})

it('blocks a token for the MCP audience, key management, ungranted scopes and disabled writes', async () => {
  const token = await bearer(['tasks:read'])
  expect((await handle(request(await bearer(['tasks:read'], issuer + '/mcp')), 'statuses.list')).status).toBe(401)
  expect((await handle(request(token), 'credentials.list')).status).toBe(403)
  expect((await handle(request(token), 'balancetes.list')).status).toBe(403)
  config.writeEnabled = false
  expect((await handle(request(await bearer(['tasks:delete']), 'DELETE'), 'tasks.delete', accountId)).status).toBe(503)
  expect(dispatch).not.toHaveBeenCalled()
})
