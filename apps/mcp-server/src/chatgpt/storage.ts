import { createHash, randomBytes } from 'node:crypto'
import type { Adapter, AdapterFactory, AdapterPayload } from 'oidc-provider'
import type { Pool } from 'pg'

const table = 'omnia_chatgpt_private.oauth_model'
const registrationLimit = 100
const pendingClientTtlSeconds = 7*24*60*60
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export function postgresAdapter(pool: Pool) {
  let nextSweep = 0
  async function expireRecords() {
    if (Date.now()<nextSweep) return
    nextSweep=Date.now()+10*60_000
    try {
      await pool.query(
        `WITH expired AS (
            SELECT model,id FROM ${table} WHERE expires_at<=now()
            ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED
          )
          DELETE FROM ${table} stored USING expired
          WHERE stored.model=expired.model AND stored.id=expired.id`,
      )
    } catch {
      console.warn('Unable to prune expired ChatGPT OAuth records')
    }
  }

  const factory: AdapterFactory = (model: string): Adapter => {
    async function findWhere(column: 'id' | 'uid' | 'userCode', value: string) {
      const match = column === 'id' ? 'id' : `data->>'${column}'`
      const result = await pool.query<{data: AdapterPayload}>(
        `SELECT data FROM ${table} WHERE model=$1 AND ${match}=$2 AND expires_at>now()`,
        [model,column === 'id' ? digest(value) : value],
      )
      return result.rows[0]?.data
    }

    return {
      async upsert(id, payload, expiresIn) {
        const ttl = expiresIn ?? (model === 'Client' ? pendingClientTtlSeconds : 3600)
        await pool.query(
          `INSERT INTO ${table}(model,id,data,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 second')
           ON CONFLICT(model,id) DO UPDATE SET data=excluded.data, expires_at=excluded.expires_at`,
          [model,digest(id),payload,ttl],
        )
        await expireRecords()
      },
      find: id => findWhere('id',id),
      findByUid: uid => findWhere('uid',uid),
      findByUserCode: code => findWhere('userCode',code),
      async consume(id) {
        const result = await pool.query(
          `UPDATE ${table} SET data=jsonb_set(data,'{consumed}',to_jsonb(floor(extract(epoch from now()))::bigint))
           WHERE model=$1 AND id=$2 AND expires_at>now() AND NOT data ? 'consumed'`,
          [model,digest(id)],
        )
        if (result.rowCount !== 1) throw new Error('OAuth artifact already consumed or expired')
      },
      async destroy(id) {
        await pool.query(`DELETE FROM ${table} WHERE model=$1 AND id=$2`,[model,digest(id)])
      },
      async revokeByGrantId(id) {
        await pool.query(`DELETE FROM ${table} WHERE model=$1 AND data->>'grantId'=$2`,[model,id])
      },
    }
  }

  return Object.assign(factory,{
    async allowRegistration() {
      const result = await pool.query(
        `INSERT INTO ${table} AS existing(model,id,data,expires_at)
         VALUES('DcrRegistrationLimit',$1,jsonb_build_object('count',1),now()+interval '1 hour')
         ON CONFLICT(model,id) DO UPDATE SET
           data=jsonb_build_object('count',CASE WHEN existing.expires_at<=now() THEN 1 ELSE (existing.data->>'count')::integer+1 END),
           expires_at=CASE WHEN existing.expires_at<=now() THEN now()+interval '1 hour' ELSE existing.expires_at END
         WHERE existing.expires_at<=now() OR (existing.data->>'count')::integer < $2
         RETURNING 1`,
        [digest('chatgpt-dcr-global'),registrationLimit],
      )
      await expireRecords()
      return result.rows.length===1
    },
    async retainClient(clientId:string) {
      await pool.query(
        `UPDATE ${table} SET expires_at=now()+interval '365 days'
         WHERE model='Client' AND id=$1 AND expires_at>now()
           AND expires_at<now()+interval '335 days'`,
        [digest(clientId)],
      )
    },
  })
}

export type LoginDecision = {accountId:string; scopes:string[]; approved:boolean}
type LoginFlow = { uid:string; requested:string[]; decision?:LoginDecision }
export type LoginFlows = {
  start(uid:string, requested:string[]):Promise<string>
  inspect(flow:string):Promise<LoginFlow|undefined>
  complete(flow:string, decision:LoginDecision):Promise<{uid:string; proof:string}|undefined>
  take(flow:string, uid:string, proof:string):Promise<LoginDecision|undefined>
}

export function postgresLoginFlows(pool: Pool): LoginFlows {
  const model = 'OmniaLoginFlow'
  return {
    async start(uid, requested) {
      const flow = randomBytes(32).toString('base64url')
      await pool.query(
        `INSERT INTO ${table}(model,id,data,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')`,
        [model,digest(flow),{uid,requested}],
      )
      return flow
    },
    async inspect(flow) {
      const result = await pool.query<{data:LoginFlow}>(
        `SELECT data FROM ${table} WHERE model=$1 AND id=$2 AND expires_at>now() AND NOT data ? 'decision'`,
        [model,digest(flow)],
      )
      return result.rows[0]?.data
    },
    async complete(flow, decision) {
      // Only the browser receiving the approval redirect gets this proof.
      const proof = randomBytes(32).toString('base64url')
      const result = await pool.query<{uid:string}>(
        `UPDATE ${table} SET data=data || $3::jsonb
         WHERE model=$1 AND id=$2 AND expires_at>now() AND NOT data ? 'decision' RETURNING data->>'uid' AS uid`,
        [model,digest(flow),{decision,proofDigest:digest(proof)}],
      )
      const uid = result.rows[0]?.uid
      return uid ? {uid,proof} : undefined
    },
    async take(flow, uid, proof) {
      const result = await pool.query<{decision:LoginDecision}>(
        `DELETE FROM ${table} WHERE model=$1 AND id=$2 AND expires_at>now() AND data->>'uid'=$3 AND data->>'proofDigest'=$4
         RETURNING data->'decision' AS decision`,
        [model,digest(flow),uid,digest(proof)],
      )
      return result.rows[0]?.decision
    },
  }
}
