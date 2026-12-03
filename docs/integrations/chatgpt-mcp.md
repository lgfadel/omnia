# Omnia no ChatGPT via MCP OAuth

O ChatGPT usa as 18 ferramentas do catálogo do Omnia para tarefas, comentários, condomínios e balancetes. Cada pessoa entra com a própria conta para autorizar as operações que seu perfil permite. A API continua aplicando as permissões atuais, a visibilidade das tarefas privadas e as regras de exclusão. As alterações são registradas com a identidade do usuário e a origem `chatgpt`.

O projeto `omnia-mcp-chatgpt` serve o endpoint OAuth. O projeto `omnia-mcp` atende o Grokbot em `https://omnia-mcp.vercel.app/mcp` com chaves `omnia_mcp_…` e sua configuração Vercel própria. [Catálogo de ferramentas](../../apps/mcp-server/README.md)

## Configuração pública

| Campo | Valor |
| --- | --- |
| MCP Streamable HTTP | `https://omnia-mcp-chatgpt.loovus.com.br/mcp` |
| Emissor OAuth | `https://omnia-mcp-chatgpt.loovus.com.br` |
| Metadados do recurso | `/.well-known/oauth-protected-resource/mcp` no emissor |
| Metadados do servidor OAuth | `/.well-known/oauth-authorization-server` no emissor |
| Cliente pré-cadastrado | `omnia-chatgpt` |
| Autenticação no token endpoint | `client_secret_post` |
| Fluxo | Authorization Code com PKCE S256 e refresh token com rotação |
| URL de retorno | Copie a URL exata exibida pelo ChatGPT para o conector |
| Escopos | `tasks:read`, `tasks:create`, `tasks:update`, `tasks:comment`, `tasks:delete`, `balancetes:read`, `balancetes:write`, `balancetes:delete` |

## Implantação

1. Aplique a migração `chatgpt_mcp_oauth` no Supabase da API alvo. Crie um login de banco dedicado, com senha gerada no gerenciador de segredos e associação somente ao papel `omnia_chatgpt_oauth`. Use a URL PostgreSQL desse login com TLS e o certificado raiz fornecido pelo Supabase. Se utilizar o pooler do Supabase, use o modo de sessão. A migração deixa os dados OAuth em um esquema privado.
2. Configure o projeto `omnia-mcp-chatgpt` no Vercel com Node 24. Implante a partir de `apps/mcp-server`, com o arquivo `vercel.chatgpt.json` selecionado via `--local-config` e o projeto explícito via `--project omnia-mcp-chatgpt`. Configure o CNAME indicado pelo Vercel no Cloudflare em modo DNS only. A URL canônica do emissor deve corresponder ao domínio publicado.
3. Configure as variáveis abaixo nos projetos correspondentes. Mantenha o recurso desligado no Omnia até validar a descoberta e registrar a URL de retorno exata. Use valores independentes nas chaves de ponte, delegação, cookies e cliente, cada uma com 32 bytes aleatórios em base64url sem preenchimento. Use uma JWK RSA privada dedicada, de pelo menos 2048 bits, em um objeto JSON com `keys`. Em caso de rotação de cookies, coloque a chave atual primeiro e as anteriores em seguida, separadas por vírgula.
4. Teste o conector privado do workspace com uma conta Omnia autorizada. Compare o catálogo com o Grokbot e valide leitura, escrita e exclusão em registros de teste. Para o aceite da Marcela, valide a leitura de tarefas e balancetes na conversa dela, com a conta dela.
5. Registre a URL publicada, os metadados, a URL de retorno e o `client_id` para quem organiza o conector. Insira o segredo no campo protegido do ChatGPT.

| Variável | Projeto | Configuração |
| --- | --- | --- |
| `OMNIA_CHATGPT_MCP_ENABLED` | Omnia web e MCP ChatGPT | `true` ativa o fluxo em cada projeto após o deploy |
| `OMNIA_CHATGPT_ISSUER` | Omnia web e MCP ChatGPT | Origem HTTPS canônica, sem barra final |
| `OMNIA_CHATGPT_BRIDGE_KEY` | Omnia web e MCP ChatGPT | Mesmo segredo de ponte nos dois projetos |
| `OMNIA_CHATGPT_DELEGATION_KEY` | Omnia web e MCP ChatGPT | Mesmo segredo de assinatura interna nos dois projetos |
| `OMNIA_CHATGPT_CONSENT_ORIGIN` | Omnia web | `https://omnia.loovus.com.br` |
| `OMNIA_API_BASE_URL` | MCP ChatGPT | `https://omnia.loovus.com.br` |
| `OMNIA_CHATGPT_CLIENT_ID` | MCP ChatGPT | `omnia-chatgpt` |
| `OMNIA_CHATGPT_CLIENT_SECRET` | MCP ChatGPT | Segredo do cliente OAuth |
| `OMNIA_CHATGPT_REDIRECT_URI` | MCP ChatGPT | Callback exato mostrado pelo ChatGPT |
| `OMNIA_CHATGPT_COOKIE_KEYS` | MCP ChatGPT | Chaves de assinatura dos cookies |
| `OMNIA_CHATGPT_JWKS` | MCP ChatGPT | Conjunto de chaves de assinatura OAuth |
| `OMNIA_CHATGPT_DATABASE_URL` | MCP ChatGPT | PostgreSQL com login dedicado ao armazenamento OAuth |
| `OMNIA_CHATGPT_DATABASE_CA_PEM` | MCP ChatGPT | Certificado raiz PEM do PostgreSQL, obtido no painel do Supabase |

Os controles existentes `OMNIA_INTEGRATIONS_READ_ENABLED` e `OMNIA_INTEGRATIONS_WRITE_ENABLED` na API também governam as chamadas do ChatGPT. Para suspender somente o ChatGPT, desligue `OMNIA_CHATGPT_MCP_ENABLED` e publique novamente os dois projetos do fluxo. O endpoint de revogação OAuth aparece nos metadados.

## Verificação local

```sh
npm run type-check:mcp
npm run build:mcp
npm run test:mcp
npm run test:run
bash supabase/tests/tasks-api/run.sh
OMNIA_CHATGPT_TEST_POSTGRES=true npm --workspace apps/mcp-server exec -- tsx --test test/chatgpt-oauth.test.ts
```

A última chamada repete o fluxo HTTP OAuth contra o PostgreSQL isolado criado pela regressão SQL, em `127.0.0.1:55432`. Os testes regulares usam armazenamento em memória e uma API de teste.
