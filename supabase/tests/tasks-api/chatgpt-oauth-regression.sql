\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION public.t_chatgpt(n integer, op text, p jsonb, scopes text[], key text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.tasks_api_dispatch_chatgpt(op,p,('20000000-0000-0000-0000-00000000000'||n)::uuid,NULL,key,gen_random_uuid(),scopes)
$$;

BEGIN;
DELETE FROM tasks_api_private.rate_limits;
INSERT INTO public.omnia_condominiums(id,name,euro,balancete_digital,active)
VALUES ('70000000-0000-0000-0000-000000000001','ChatGPT Fixture','Londrina',true,true);
SELECT public.test_assert(has_function_privilege('service_role','public.tasks_api_dispatch_chatgpt(text,jsonb,uuid,text,text,uuid,text[])','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.tasks_api_dispatch_chatgpt(text,jsonb,uuid,text,text,uuid,text[])','EXECUTE'),
  'delegated RPC can only be invoked by the service role');
SELECT public.test_assert(NOT has_schema_privilege('authenticated','omnia_chatgpt_private','USAGE')
  AND has_schema_privilege('omnia_chatgpt_oauth','omnia_chatgpt_private','USAGE')
  AND NOT has_schema_privilege('omnia_chatgpt_oauth','tasks_api_private','USAGE'),
  'OAuth model storage role has no access to API internals');
SET LOCAL ROLE service_role;
SELECT public.test_assert('tasks:delete'=ANY(public.chatgpt_mcp_account_scopes('20000000-0000-0000-0000-000000000001')),'eligible actor can consent to task operations');
SELECT public.test_assert(public.t_chatgpt(1,'credentials.list','{}',ARRAY['tasks:read'])#>>'{error,code}'='INVALID_AUDIENCE','delegation cannot manage keys');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.list','{}',NULL)#>>'{error,code}'='INVALID_AUDIENCE','delegation without scopes fails closed');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.create','{"title":"Read only"}',ARRAY['tasks:read'],'missing')#>>'{error,code}'='INSUFFICIENT_SCOPE','read cannot create');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.create','{"title":"Unknown tag","tags":["nobody-created-this"]}',ARRAY['tasks:create'],'bad-tag')#>>'{error,code}'='UNKNOWN_TAG','delegation uses the same catalog checks');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.create','{"title":"Recurring","recurrence":null}',ARRAY['tasks:create'],'recurrence')#>>'{error,code}'='FORBIDDEN','delegation cannot configure a recurrence');
SELECT public.t_chatgpt(1,'tasks.create','{"title":"OAuth test","isPrivate":true}',ARRAY['tasks:create'],'repeat-1') AS r \gset task_
SELECT public.test_assert(:'task_r'::jsonb->>'status'='201','scoped actor creates a task');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.create','{"title":"OAuth test","isPrivate":true}',ARRAY['tasks:create'],'repeat-1')=:'task_r'::jsonb,'legitimate retry returns the same response');
SELECT public.test_assert(public.t_chatgpt(2,'tasks.get',jsonb_build_object('id',:'task_r'::jsonb#>>'{data,id}'),ARRAY['tasks:read'])->>'status'='404','private task hidden from another actor');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.delete',jsonb_build_object('id',:'task_r'::jsonb#>>'{data,id}'),ARRAY['tasks:update'])#>>'{error,code}'='INSUFFICIENT_SCOPE','task deletion has a separate scope');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.delete',jsonb_build_object('id',:'task_r'::jsonb#>>'{data,id}'),ARRAY['tasks:delete'])->>'status'='200','task creator with scope can delete');
SELECT public.t_chatgpt(1,'balancetes.upsert','{"condominiumId":"70000000-0000-0000-0000-000000000001","competencia":"01/2026","generatedAt":"2026-02-10T09:00:00-03:00"}',ARRAY['balancetes:write'],'balance') AS r \gset bal_
SELECT public.test_assert(:'bal_r'::jsonb#>>'{data,action}'='create','scoped balancete write works');
SELECT public.test_assert(public.t_chatgpt(1,'balancetes.get',jsonb_build_object('id',:'bal_r'::jsonb#>>'{data,id}'),ARRAY['tasks:read'])#>>'{error,code}'='INSUFFICIENT_SCOPE','task permission does not grant balancetes');
SELECT public.test_assert(public.t_chatgpt(1,'balancetes.get',jsonb_build_object('id',:'bal_r'::jsonb#>>'{data,id}'),ARRAY['balancetes:read'])->>'status'='200','scoped balancete read works');
SELECT public.test_assert(public.t_chatgpt(1,'balancetes.delete',jsonb_build_object('id',:'bal_r'::jsonb#>>'{data,id}'),ARRAY['balancetes:delete'])->>'status'='200','scoped balancete delete works');
RESET ROLE;
SELECT public.test_assert((SELECT count(*) FROM tasks_api_private.audit WHERE integration_source='chatgpt' AND actor_id='10000000-0000-0000-0000-000000000001')=4,'committed mutations are audited under the actor and channel');
UPDATE public.omnia_users SET active=false WHERE auth_user_id='20000000-0000-0000-0000-000000000001';
SET LOCAL ROLE service_role;
SELECT public.test_assert(cardinality(public.chatgpt_mcp_account_scopes('20000000-0000-0000-0000-000000000001'))=0,'inactive users may not consent');
SELECT public.test_assert(public.t_chatgpt(1,'tasks.list','{}',ARRAY['tasks:read'])#>>'{error,code}'='ACTOR_DISABLED','existing OAuth delegation follows subsequent user deactivation');
ROLLBACK;
SELECT 'ChatGPT OAuth delegation regression passed' AS result;
