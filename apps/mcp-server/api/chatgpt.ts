import type { IncomingMessage, ServerResponse } from 'node:http'
import { Pool } from 'pg'
import { loadChatgptConfig } from '../src/chatgpt/config.js'
import { createChatgptOAuthHandler } from '../src/chatgpt/oauth.js'
import { postgresAdapter, postgresLoginFlows } from '../src/chatgpt/storage.js'

let handle: ReturnType<typeof createChatgptOAuthHandler> | undefined

export default async function chatgpt(req:IncomingMessage, res:ServerResponse) {
  try {
    if (!handle) {
      const config = loadChatgptConfig(process.env)
      if (!config) {
        res.statusCode=404
        res.setHeader('Cache-Control','no-store')
        res.end()
        return
      }
      const dbUrl = new URL(config.dbUrl)
      // Apply an explicit TLS policy even if a connection string supplies its own options.
      for (const param of ['ssl','sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) dbUrl.searchParams.delete(param)
      const pool = new Pool({
        connectionString:dbUrl.href, ssl:{rejectUnauthorized:true,ca:config.dbCa}, max:3, connectionTimeoutMillis:3000,
        query_timeout:4000, statement_timeout:4000, idleTimeoutMillis:10000,
      })
      pool.on('error',()=>console.error('ChatGPT OAuth database connection unavailable'))
      handle = createChatgptOAuthHandler(config,postgresAdapter(pool),postgresLoginFlows(pool))
    }
    await handle(req,res)
  } catch {
    if (!res.headersSent) {
      res.statusCode=503
      res.setHeader('Cache-Control','no-store')
    }
    res.end()
  }
}
