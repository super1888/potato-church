-- This identity has no usable login or OAuth identity. Refuse a UUID collision.
do $$
declare official constant uuid := '71d03000-0000-4000-9000-000000000001';
begin
  if exists(select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='banned_until') then
    insert into auth.users(id,banned_until) values (official,'9999-12-31 00:00:00+00');
  else
    -- The loopback auth fixture requires email. Its OTP validator rejects this sentinel.
    insert into auth.users(id,email) values (official,'system:official-ai');
  end if;
  insert into public.accounts(id,nickname) values (official,'土豆神');
end;
$$;

alter table public.content_versions
  drop constraint content_versions_content_kind_check,
  add constraint content_versions_content_kind_check
    check (content_kind in ('original','reply','comment','challenge','repost','duo','inscription')),
  add constraint official_ai_identity check (
    ((author_kind='official_ai')=is_ai) and
    ((author_id='71d03000-0000-4000-9000-000000000001')=is_ai) and
    ((content_kind='inscription')=is_ai)
  ),
  add constraint inscription_provenance check (content_kind<>'inscription' or (
    stamp_code='fiction' and source_version_id is null and credit='土豆神' and
    provenance ?& array['use_object_id','inputs'] and jsonb_typeof(provenance->'use_object_id')='string' and
    (provenance->>'use_object_id') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and
    jsonb_typeof(provenance->'inputs')='array' and jsonb_array_length(provenance->'inputs')>=2 and
    jsonb_array_length(provenance->'inputs') = jsonb_array_length(jsonb_path_query_array(provenance,
      '$.inputs[*] ? (@.type() == "object" && @.sentence_version_id.type() == "string" &&
        @.sentence_version_id like_regex "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$" &&
        @.ai_submit_revision.type() == "number" && @.ai_submit_revision >= 1 &&
        @.ai_submit_revision <= 2147483647 && @.ai_submit_revision == @.ai_submit_revision.floor())'))
  )),
  drop constraint content_version_payload,
  add constraint content_version_payload check (
    case
      when content_kind='duo' then body='{}'::jsonb
      when content_kind='inscription' then
        body ? 'text' and jsonb_typeof(body->'text')='string' and (body->>'text') ~ '[^[:space:]]'
      when content_kind='original' and stamp_code='fiction' and author_kind='human' then
        body ?& array['subject','reason','conclusion'] and
        jsonb_typeof(body->'subject')='string' and btrim(body->>'subject')<>'' and
        jsonb_typeof(body->'reason')='string' and btrim(body->>'reason')<>'' and
        jsonb_typeof(body->'conclusion')='string' and btrim(body->>'conclusion')<>''
      when content_kind<>'original' then
        body ? 'text' and jsonb_typeof(body->'text')='string' and btrim(body->>'text')<>'' and
        (content_kind not in ('reply','challenge') or
         (body ? 'reason' and jsonb_typeof(body->'reason')='string' and btrim(body->>'reason')<>''))
      else true
    end
  );

-- Editorial review follows the visible publication even while its owner previews a new inscription.
-- CREATE OR REPLACE preserves the server-only EXECUTE ACLs from 0009.
create or replace function public.decide_s1_editorial(
  p_editor uuid, p_action text, p_intent uuid, p_work uuid, p_version uuid, p_reason text
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  previous record;
  target public.works%rowtype;
  case_id uuid;
begin
  p_reason:=btrim(p_reason);
  if p_reason is null or length(p_reason) not between 1 and 1500 or p_action not in ('feature','rewrite','takedown') then
    raise exception 'INVALID_DECISION' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_editor::text || p_action || p_intent::text,0));
  select id, work_id, version_id, reason into previous from public.editorial_cases
    where requester_id=p_editor and operation=p_action and intent_key=p_intent;
  if not found then
    select id, work_id, version_id, reason into previous from public.editorial_decisions
      where editor_id=p_editor and operation=p_action and intent_key=p_intent;
  end if;
  if found then
    if (previous.work_id,previous.version_id,previous.reason) is distinct from (p_work,p_version,p_reason) then
      raise exception 'INTENT_MISMATCH' using errcode='22023';
    end if;
    return previous.id;
  end if;
  select * into target from public.works where id=p_work for update;
  if not found then raise exception 'WORK_NOT_FOUND' using errcode='22023'; end if;
  if coalesce((select p.container_version_id from public.use_objects u join public.publications p on p.use_object_id=u.id
               where u.host_work_id=p_work),
              target.current_version_id)<>p_version then raise exception 'VERSION_CHANGED' using errcode='22023'; end if;
  if target.state<>'published' then raise exception 'WORK_NOT_PUBLIC' using errcode='22023'; end if;
  insert into public.editorial_cases(requester_id,intent_key,operation,work_id,version_id,work_revision,reason)
    values(p_editor,p_intent,p_action,p_work,p_version,target.revision,p_reason) returning id into case_id;
  return case_id;
end;
$$;

create or replace function public.resolve_s2_editorial(p_reviewer uuid,p_case uuid,p_verdict text)
returns text language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  c public.editorial_cases%rowtype;
  w public.works%rowtype;
begin
  if p_verdict not in ('approved','dismissed') or p_verdict is null then raise exception 'INVALID_DECISION'; end if;
  select * into strict c from public.editorial_cases where id=p_case for update;
  if c.state<>'pending_independent_review' then
    if c.reviewer_id<>p_reviewer or c.state<>p_verdict then raise exception 'ALREADY_DECIDED'; end if;
    return c.state;
  end if;
  select * into strict w from public.works where id=c.work_id for update;
  -- Serialize conflict-registry changes against this final determination.
  lock table public.editorial_conflicts in share mode;
  perform 1 from public.editorial_reviewers where account_id=p_reviewer and available for share;
  if not found or p_reviewer=c.requester_id or exists (
    select 1 from (
      select w.owner_id as id union select c.requester_id union
      select v.author_id from public.work_parts p join public.content_versions v on v.id=p.sentence_version_id
        where p.container_version_id=c.version_id
    ) involved where involved.id=p_reviewer or exists (select 1 from public.editorial_conflicts
      where (reviewer_id=p_reviewer and author_id=involved.id) or (author_id=p_reviewer and reviewer_id=involved.id))
  ) then return c.state; end if;
  if p_verdict='approved' then
    if coalesce((select p.container_version_id from public.use_objects u join public.publications p on p.use_object_id=u.id
                 where u.host_work_id=c.work_id),
                w.current_version_id)<>c.version_id or w.revision<>c.work_revision then raise exception 'VERSION_CHANGED'; end if;
    if w.state<>'published' then raise exception 'WORK_NOT_PUBLIC'; end if;
    if exists(select 1 from public.editorial_decisions where work_id=w.id and version_id=c.version_id and operation=c.operation)
      or (c.operation='feature' and exists(select 1 from public.rank_evidence where canonical_work_id=w.id
          and source_version_id=c.version_id and source_kind='featured' and status='accepted')) then raise exception 'ALREADY_DECIDED'; end if;
    insert into public.editorial_decisions(id,editor_id,operation,intent_key,work_id,version_id,reason)
      values(c.id,p_reviewer,c.operation,c.id,w.id,c.version_id,c.reason);
    if c.operation in ('rewrite','takedown') then
      insert into public.editorial_notice_recipients(account_id,decision_id)
        select w.owner_id,c.id
        union
        select v.author_id,c.id from public.publication_parts selected
          join public.work_parts p using(container_version_id,position)
          join public.content_versions v on v.id=p.sentence_version_id
        where selected.container_version_id=c.version_id and not v.is_ai;
    end if;
    if c.operation='feature' then
      insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,review_id,reason)
        values(w.id,'featured',c.id,c.version_id,p_reviewer,c.id,c.reason);
    elsif c.operation='takedown' then
      update public.works set state='moderated',revision=revision+1 where id=w.id;
      update public.rank_evidence set status='withdrawn' where canonical_work_id=w.id and source_kind='featured' and status='accepted';
    end if;
  end if;
  update public.editorial_cases set state=p_verdict,reviewer_id=p_reviewer where id=c.id;
  return p_verdict;
end;
$$;
