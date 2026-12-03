\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000005');
insert into public.workspace_memberships(workspace_id,user_id,role,status) values
  ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005','viewer','active');
insert into public.workspace_permissions values
  ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','history.read.shared'),
  ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000004','history.read.workspace'),
  ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005','history.read.shared');
set role service_role;
select public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('1',64),'Pending payments','orders.pending_payment',null,'2026-11-30','demo',gen_random_uuid()) as shared \gset
select public.wi_begin('00000000-0000-0000-0000-000000000001',repeat('2',64),'Unclear request','needs_clarification','Which records?','2026-11-30','demo',gen_random_uuid()) as private \gset
select set_config('test.shared', :'shared'::jsonb->>'workflowId', true), set_config('test.private', :'private'::jsonb->>'workflowId', true);
do $$ declare result jsonb; begin
  result := public.wi_history('00000000-0000-0000-0000-000000000002','shared',20,null,null,gen_random_uuid());
  if jsonb_array_length(result->'items') <> 1 or result->'items'->0->>'workflowId' <> current_setting('test.shared') then raise exception 'shared history included a private workflow'; end if;
  perform public.wi_detail('00000000-0000-0000-0000-000000000002',current_setting('test.shared')::uuid,gen_random_uuid(),null);
  begin
    perform public.wi_detail('00000000-0000-0000-0000-000000000002',current_setting('test.private')::uuid,gen_random_uuid(),null);
    raise exception 'private workflow visible';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
  begin
    perform public.wi_detail('00000000-0000-0000-0000-000000000005',current_setting('test.shared')::uuid,gen_random_uuid(),null);
    raise exception 'cross-workspace workflow visible';
  exception when raise_exception then if sqlerrm <> 'NOT_FOUND' then raise; end if; end;
  perform public.wi_detail('00000000-0000-0000-0000-000000000001',current_setting('test.private')::uuid,gen_random_uuid(),null);
  perform public.wi_detail('00000000-0000-0000-0000-000000000004',current_setting('test.private')::uuid,gen_random_uuid(),null);
end $$;
reset role;
rollback;
