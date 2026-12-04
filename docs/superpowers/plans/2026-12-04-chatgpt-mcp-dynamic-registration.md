# ChatGPT MCP Dynamic Registration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let ChatGPT create its OAuth client on the isolated Omnia MCP issuer so a stale static client secret cannot block token exchange.

**Architecture:** Enable OAuth Dynamic Client Registration only on the ChatGPT MCP issuer. Keep PKCE S256 required and persist client records using the existing Postgres adapter. The OAuth interaction and token checks must reject any registered client unless it uses the exact ChatGPT callback configured in Vercel, authorization-code flow, and `client_secret_post`. Preserve the static client for compatibility, the existing tool set, the consented scopes, and the separate Grokbot endpoint.

**Tech Stack:** Node.js 22+, TypeScript, `oidc-provider` 9.16.0, Vercel Functions, Postgres.

## Global Constraints

- Keep `https://omnia-mcp.vercel.app/mcp` and its API-key authentication unchanged.
- Keep the ChatGPT endpoint separate at `https://omnia-mcp-chatgpt.loovus.com.br/mcp`.
- Require Authorization Code + PKCE S256 and the exact configured ChatGPT redirect URI.
- Do not log or expose client secrets, access tokens, or authorization codes.
- The initial user grant remains read-only (`tasks:read`, `balancetes:read`) plus `openid` and `offline_access`.

---

### Task 1: Add a failing OAuth registration regression test

**Files:**
- Modify: `apps/mcp-server/test/chatgpt-oauth.test.ts`

**Interfaces:**
- Consumes: existing local `oidc-provider` test server and Postgres-compatible adapter fixture.
- Produces: assertions that the discovery document publishes DCR, valid ChatGPT callbacks can register and exchange a code, and any other callback is rejected.

- [x] **Step 1: Add the DCR test before production changes.** Register a client using the configured callback; assert the registration response returns a client secret, the token exchange works, and the client can list all 18 MCP tools. Register a client with `https://attacker.example/callback` and confirm its OAuth interaction is rejected before consent.
- [x] **Step 2: Run the OAuth test and confirm the missing registration endpoint causes failure.** Run `npm run test -- --test-name-pattern="ChatGPT OAuth"` from `apps/mcp-server`. The original failure was the missing `registration_endpoint` in discovery.

### Task 2: Enable constrained DCR on the ChatGPT issuer

**Files:**
- Modify: `apps/mcp-server/src/chatgpt/oauth.ts`
- Modify: `apps/mcp-server/src/chatgpt/mcp.ts`
- Modify: `apps/mcp-server/test/chatgpt-oauth.test.ts`
- Modify: `apps/mcp-server/vercel.chatgpt.json`

**Interfaces:**
- Consumes: `OAuthConfig.redirectUri`, the existing `clientAuthMethods`, and the existing adapter.
- Produces: `/reg` in OAuth discovery and checks that reject authorization/token use unless the client has exactly `config.redirectUri`, an authorization-code flow, and `client_secret_post`; all other issuer routes retain their existing behavior.

- [x] **Step 1: Enable DCR with no initial-access-token requirement, no registration-management token, and `client_secret_post` as the client default.** Keep `clientAuthMethods` limited to `client_secret_post`.
- [x] **Step 2: Set DCR defaults to `authorization_code`, optional `refresh_token`, and response type `code`; check each client again before showing Omnia consent and before accepting its token.** Only the configured ChatGPT callback and `client_secret_post` pass. Dynamic clients receive only `tasks:read` and `balancetes:read`; the static client remains compatible with its existing scopes. Authorization code remains PKCE protected.
- [x] **Step 3: Add the `/reg` request path to the issuer allowlist and Vercel rewrite without changing the static client configuration.
- [x] **Step 4: Run the OAuth test after each change; the final run passes all 28 MCP server tests, including DCR read-only grants, rate limits, bounded pending-client retention, authorized-client renewal, and refresh-token grant checks.

### Task 3: Document the connection recovery and verify production

**Files:**
- Modify: `docs/integrations/chatgpt-mcp.md`
- Deploy: Vercel project `omnia-mcp-chatgpt` only.

**Interfaces:**
- Consumes: the exact configured ChatGPT redirect URI and production DCR metadata.
- Produces: operator instructions for creating a replacement ChatGPT connector using DCR and a verified production token exchange.

- [x] **Step 1: Document DCR behavior and the callback check at authorization/token time; keep the read-only first-grant guidance.
- [x] **Step 2: Build and run the requested OAuth regression tests.** `npm run type-check:mcp`, `npm run build:mcp`, and `npm run test:mcp` pass; 28 tests pass. Dynamic grants are read-only, registration is limited to 100 per hour, pending clients expire after seven days, authorized clients renew for one year, and auth-code-only clients do not receive unusable refresh tokens.
- [ ] **Step 3: Deploy the source to `omnia-mcp-chatgpt`, then verify the production discovery document and the allowed/rejected client flows.
- [ ] **Step 4: Create a replacement ChatGPT app without static OAuth credentials, install it, complete the read-only consent, and verify an authenticated read-only MCP call.
- [ ] **Step 5: Confirm Grokbot remains available with its existing key-authenticated endpoint and report the connector IDs and remaining status without revealing secrets.
