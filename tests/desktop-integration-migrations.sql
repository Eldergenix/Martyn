-- Run as the database operator after 034/035. Set praxa.test_owner to the
-- authenticated fixture owner; praxa.test_product defaults to praxa-ios.
-- Every write rolls back. No scheduler reclaim, admission success, or dispatch.
begin;
do $fixture$
declare
  actor uuid := current_setting('praxa.test_owner')::uuid;
  product text := coalesce(nullif(current_setting('praxa.test_product',true),''),'praxa-ios');
  prefix text := 'desktop-integration-'||gen_random_uuid()::text;
  model_id text; chat uuid; foreign_chat uuid; foreign_actor uuid; denied_chat uuid;
  account public.connected_accounts%rowtype; selected jsonb;
  authority jsonb; consent jsonb; spec jsonb; saved jsonb; replay jsonb; result jsonb;
  fixture_routine_id text; run_result jsonb; run_id uuid; queued public.praxa_platform_routine_runs%rowtype;
  used integer; limit_case integer; future_at timestamptz := clock_timestamp()+interval '1 hour';
begin
  perform public.praxa_platform_enroll(actor,product);
  select routes.model into model_id from public.praxa_platform_products p
    join public.praxa_platform_product_grants g on g.product_id=p.id,
    lateral unnest(p.allowed_models) routes(model)
    where p.id=product and p.enabled and g.user_id=actor and g.revoked_at is null
      and (g.expires_at is null or g.expires_at>clock_timestamp()) and routes.model=any(g.allowed_models)
      and array['conversation.read','routines.read','routines.write']::text[] <@ p.capabilities
      and array['conversation.read','routines.read','routines.write']::text[] <@ g.capabilities
    order by case routes.model when 'gpt-6.1-sol' then 0 when 'gpt-6-luna' then 1 else 2 end,routes.model limit 1;
  if model_id is null then raise exception 'Fixture owner lacks current routine/model authority'; end if;
  chat := (public.praxa_platform_create_conversation(actor,product,'Rollback integration fixture',prefix,'{}')->>'id')::uuid;
  select id into foreign_actor from auth.users where id<>actor order by id limit 1;
  if foreign_actor is null then raise exception 'Fixture requires an existing foreign user'; end if;
  foreign_chat := (public.praxa_platform_create_conversation(foreign_actor,product,'Rollback foreign fixture',prefix,'{}')->>'id')::uuid;
  authority := jsonb_build_object('model',model_id,'selectedAccountId',null,'grant',jsonb_build_object(
    'models',jsonb_build_array(model_id),'accountIds','[]'::jsonb,
    'capabilities',jsonb_build_array('conversation.read','routines.read','routines.write')));
  consent := jsonb_build_object('readContext',true,'expiresAt',clock_timestamp()+interval '7 days',
    'maxOperations',10,'maxRunsPerDay',10,'maxConcurrentRuns',1,'dataScope',jsonb_build_array('routine.context'));
  spec := jsonb_build_object('name','Rollback routine','prompt','Database-only fixture; never dispatch',
    'trigger',jsonb_build_object('type','cron','schedule','0 12 * * *','timeZone','UTC'),'isEnabled',false);

  -- 034: selection writes only current, eligible account revisions to owned chats.
  select ca.* into account from public.praxa_platform_selection_accounts(actor,product) eligible
    join public.connected_accounts ca on ca.id::text=eligible.id
    where ca.user_id=actor and ca.product_id=product and ca.provider='composio' order by ca.id limit 1;
  if not found then raise exception 'Fixture needs an eligible Composio account in product %',product; end if;
  selected := public.praxa_platform_select_connector_account(actor,product,chat,account.id,account.revision);
  if selected->>'account_id' is distinct from account.id::text then raise exception 'Current selection failed'; end if;
  begin
    perform public.praxa_platform_select_connector_account(actor,product,chat,account.id,account.revision+1);
    raise exception 'Stale selection accepted';
  exception when sqlstate 'PT409' then
    if sqlerrm<>'account_revision_changed' then raise; end if;
  end;
  begin
    perform public.praxa_platform_select_connector_account(actor,product,foreign_chat,account.id,account.revision);
    raise exception 'Foreign selection accepted';
  exception when sqlstate 'PT403' then null; end;
  if not exists(select 1 from public.praxa_platform_account_selections where conversation_id=chat
    and account_id=account.id and account_revision=account.revision and user_id=actor and product_id=product)
    or exists(select 1 from public.praxa_platform_account_selections where conversation_id=foreign_chat) then
    raise exception 'Denied selection changed persisted ownership/revision'; end if;

  -- 035: paused authoring, exact replay, key conflict, and revision CAS.
  saved := public.praxa_platform_human_routine_save(actor,product,chat,null,null,prefix||'-create',spec,authority,consent,null);
  fixture_routine_id := saved->>'id';
  replay := public.praxa_platform_human_routine_save(actor,product,chat,null,null,prefix||'-create',spec,authority,consent,null);
  if replay is distinct from saved or saved->>'state' is distinct from 'paused' or (saved->>'revision')::bigint is distinct from 1 then
    raise exception 'Paused create/replay contract failed'; end if;
  if public.praxa_platform_human_routine_get(actor,product,fixture_routine_id) is distinct from saved then
    raise exception 'Get differs from create'; end if;
  begin
    perform public.praxa_platform_human_routine_save(actor,product,chat,null,null,prefix||'-create',
      spec||'{"name":"Different"}'::jsonb,authority,consent,null);
    raise exception 'Conflicting create key accepted';
  exception when sqlstate 'PT409' then
    if sqlerrm<>'praxa_routine_idempotency_conflict' then raise; end if;
  end;
  foreach denied_chat in array array[gen_random_uuid(),foreign_chat] loop
    begin
      perform public.praxa_platform_human_routine_save(actor,product,denied_chat,null,null,
        prefix||'-denied-'||denied_chat::text,spec,authority,consent,null);
      raise exception 'Missing/foreign chat accepted';
    exception when sqlstate 'PT403' then null; end;
  end loop;
  spec := spec||'{"name":"Updated rollback routine"}'::jsonb;
  result := public.praxa_platform_human_routine_save(actor,product,chat,fixture_routine_id,1,prefix||'-update',spec,authority,consent,null);
  if (result->>'revision')::bigint is distinct from 2 or result->>'name' is distinct from spec->>'name' then raise exception 'Update failed'; end if;
  begin
    perform public.praxa_platform_human_routine_save(actor,product,chat,fixture_routine_id,1,prefix||'-stale',spec,authority,consent,null);
    raise exception 'Stale routine revision accepted';
  exception when sqlstate 'PT409' then
    if sqlerrm<>'praxa_routine_revision_conflict' then raise; end if;
  end;
  result := public.praxa_platform_human_routine_decision(actor,product,fixture_routine_id,2,prefix||'-resume','resume',future_at);
  if result#>>'{routine,state}' is distinct from 'active' or (result#>>'{routine,revision}')::bigint is distinct from 3 then raise exception 'Resume failed'; end if;

  -- Manual Run queues once; replay consumes no extra budget. A queued run is not a lease.
  run_result := public.praxa_platform_human_routine_run(actor,product,fixture_routine_id,3,prefix||'-run');
  replay := public.praxa_platform_human_routine_run(actor,product,fixture_routine_id,3,prefix||'-run');
  run_id := (run_result->>'id')::uuid;
  select * into queued from public.praxa_platform_routine_runs where id=run_id;
  select used_operations into used from public.praxa_platform_human_routine_consents where id=(
    select standing_human_consent_id from public.praxa_platform_routines where id=fixture_routine_id);
  if replay is distinct from run_result or run_result->>'state' is distinct from 'pending' or queued.id is null
    or queued.submission_id is not null or queued.lease_until is not null or used is distinct from 1
    or (select count(*) from public.praxa_platform_routine_runs r where r.routine_id=fixture_routine_id)<>1 then
    raise exception 'Manual queue/replay consumed or admitted twice'; end if;
  begin
    perform public.praxa_platform_admit_routine_submission(actor,product,run_id,queued.lease_id,prefix||'-no-dispatch',authority->'grant');
    raise exception 'Null lease admitted before scheduler reclaim';
  exception when sqlstate 'PT409' then
    if sqlerrm<>'praxa_routine_lease_conflict' then raise; end if;
  end;
  if exists(select 1 from public.praxa_platform_submissions where conversation_id=chat)
    or exists(select 1 from public.praxa_platform_routine_runs where id=run_id and submission_id is not null) then
    raise exception 'Lease refusal created a submission'; end if;
  begin
    perform public.praxa_platform_human_routine_run(actor,product,fixture_routine_id,3,prefix||'-blocked');
    raise exception 'Unresolved queued run allowed replay';
  exception when sqlstate 'PT403' then null; end;
  result := public.praxa_platform_human_routine_history(actor,product,fixture_routine_id,null,50);
  if result->'complete' is distinct from 'true'::jsonb or jsonb_array_length(result->'items') is distinct from 1
    or result#>>'{items,0,id}' is distinct from run_id::text or result#>>'{items,0,state}' is distinct from 'pending' then
    raise exception 'Run history contract failed'; end if;
  result := public.praxa_platform_human_routine_decision(actor,product,fixture_routine_id,3,prefix||'-pause','pause',null);
  if result#>>'{routine,state}' is distinct from 'paused' or (result#>>'{routine,revision}')::bigint is distinct from 4 then raise exception 'Pause failed'; end if;
  select used_operations into used from public.praxa_platform_human_routine_consents where id=(result#>>'{routine,grantId}')::uuid;
  if used is distinct from 1 then raise exception 'Pause reset the consumed budget'; end if;
  result := public.praxa_platform_human_routine_decision(actor,product,fixture_routine_id,4,prefix||'-delete','delete',null);
  if result->'routine' is distinct from 'null'::jsonb then raise exception 'Delete receipt failed'; end if;
  result := public.praxa_platform_human_routine_list(actor,product,chat,null,100);
  if result->'items' is distinct from '[]'::jsonb then raise exception 'Deleted routine remains listed'; end if;

  -- Isolate total and daily ceilings from the unresolved-run fence. Only these
  -- never-admitted fixture rows are denied locally; no success receipt is forged.
  for limit_case in 1..2 loop
    consent := consent||jsonb_build_object('maxOperations',case limit_case when 1 then 1 else 10 end,
      'maxRunsPerDay',case limit_case when 1 then 10 else 1 end);
    result := public.praxa_platform_human_routine_save(actor,product,chat,null,null,prefix||'-budget-'||limit_case,
      spec||'{"isEnabled":true}'::jsonb,authority,consent,future_at);
    fixture_routine_id := result->>'id';
    run_result := public.praxa_platform_human_routine_run(actor,product,fixture_routine_id,1,prefix||'-budget-run-'||limit_case);
    update public.praxa_platform_routine_runs set state='denied',receipt='{"code":"transaction_fixture_no_dispatch"}'::jsonb
      where id=(run_result->>'id')::uuid and submission_id is null;
    begin
      perform public.praxa_platform_human_routine_run(actor,product,fixture_routine_id,1,prefix||'-budget-denied-'||limit_case);
      raise exception 'Budget ceiling % accepted another run',limit_case;
    exception when sqlstate 'PT403' then null; end;
    select used_operations into used from public.praxa_platform_human_routine_consents where id=(result->>'grantId')::uuid;
    if used is distinct from 1 or (select count(*) from public.praxa_platform_routine_runs r where r.routine_id=fixture_routine_id)<>1 then
      raise exception 'Denied budget reservation mutated counters'; end if;
  end loop;
  raise notice '034/035 behavior passed: selection, CRUD/CAS/idempotency, scope, history, budgets, null lease; rolling back';
end;
$fixture$;
rollback;
