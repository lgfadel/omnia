const chatgptConsent = /^\/api\/mcp-chatgpt\/consent\?flow=[A-Za-z0-9_-]{43}$/

export function authDestination(next:string|null) {
  if (next && (/^\/notificacoes\/[0-9a-f-]{36}$/i.test(next) || chatgptConsent.test(next))) return next
  return '/'
}
