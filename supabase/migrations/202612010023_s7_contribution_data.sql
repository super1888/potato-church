alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check(operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report','create_duo','publish_duo',
     'set_grant','withdraw_grants','editorial_request','editorial_resolve','ai_budget_update','ai_request',
     'create_shrine','publish_shrine','export','kitchen_vote','kitchen_claim','kitchen_wish_withdraw',
     'photo_upload','photo_grant','photo_withdraw','rank_evidence','rank_decision','rank_appeal'));
alter table public.reference_edges drop constraint reference_edges_kind_check,
  add constraint reference_edges_kind_check check(kind in ('reply','comment','challenge','repost','reproduction','adaptation','sourced_addition'));

create table public.contribution_editors (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  available boolean not null default true
);

-- Approval marks the exact version eligible for public display. A later draft
-- never replaces the last approved edition before its own sources are checked.
create table public.local_fact_editions (
  version_id uuid primary key references public.content_versions(id),
  expected_work_revision integer not null check(expected_work_revision>=0),
  approved_by uuid references public.accounts(id),
  approved_at timestamptz,
  check((approved_by is null)=(approved_at is null))
);

create table public.contributions (
  increment_id uuid primary key default gen_random_uuid(),
  canonical_work_id uuid not null unique references public.works(id),
  contributor_id uuid not null references public.accounts(id),
  evidence_version_id uuid not null,
  direction text not null check (direction in ('fiction','kitchen','local')),
  base_points integer generated always as (case direction when 'fiction' then 1 else 3 end) stored,
  state text not null default 'pending' check (state in ('pending','counted','withdrawn','merged')),
  reason text not null check (length(btrim(reason)) between 1 and 1500),
  qualified_at timestamptz,
  revision integer not null default 1 check (revision>0),
  merged_into uuid references public.contributions(increment_id),
  check ((state='merged')=(merged_into is not null) and merged_into is distinct from increment_id),
  foreign key(canonical_work_id,evidence_version_id) references public.content_versions(work_id,id),
  foreign key(contributor_id,evidence_version_id) references public.content_versions(author_id,id)
);
create index contributions_author on public.contributions(contributor_id,state,increment_id);
create index contributions_merge on public.contributions(merged_into) where merged_into is not null;
create table public.representative_works (
  canonical_work_id uuid primary key references public.works(id),
  contributor_id uuid not null references public.accounts(id),
  state text not null check(state in ('counted','withdrawn','merged')),
  reason text not null check(length(btrim(reason)) between 1 and 1500),
  revision integer not null default 1 check(revision>0)
);
create index representative_works_author on public.representative_works(contributor_id,state);

-- Atlas evidence retains its original status and identity. Eligibility for
-- contribution rewards has a separate lifecycle and can remain unresolved.
create table public.contribution_evidence (
  id uuid primary key default gen_random_uuid(),
  canonical_work_id uuid not null references public.works(id),
  canonical_version_id uuid,
  source_kind text not null check(source_kind in ('featured','remake','sourced_addition')),
  source_id uuid not null,
  source_work_id uuid not null,
  source_version_id uuid not null,
  reference_id uuid references public.reference_edges(id),
  rank_evidence_id uuid unique references public.rank_evidence(id),
  state text not null default 'pending' check(state in ('pending','counted','withdrawn')),
  reason text not null check(length(btrim(reason)) between 1 and 1500),
  qualified_at timestamptz,
  unique(canonical_work_id,source_kind,source_id),
  foreign key(source_work_id,source_version_id) references public.content_versions(work_id,id),
  foreign key(canonical_work_id,canonical_version_id) references public.content_versions(work_id,id)
);
create index contribution_evidence_work on public.contribution_evidence(canonical_work_id,state);
create index contribution_evidence_source on public.contribution_evidence(source_work_id,source_version_id);

create table public.contribution_standings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  points integer not null check(points>=0),
  representatives integer not null check(representatives>=0),
  level integer not null check(level between 0 and 10)
);

create table public.contribution_reviews (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('qualification','report','appeal')),
  work_id uuid not null references public.works(id),
  version_id uuid not null references public.content_versions(id),
  contribution_id uuid references public.contributions(increment_id),
  evidence_id uuid references public.contribution_evidence(id),
  -- Neither target column is set for a representative-work case.
  check(contribution_id is null or evidence_id is null),
  requested_by uuid not null references public.accounts(id),
  reason text not null check(length(btrim(reason)) between 1 and 1500),
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz
);
create index contribution_reviews_pending on public.contribution_reviews(work_id,id) where closed_at is null;
create unique index contribution_one_open_qualification on public.contribution_reviews
  (work_id,version_id,contribution_id,evidence_id) nulls not distinct
  where kind='qualification' and closed_at is null;
create table public.contribution_review_actions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.contribution_reviews(id),
  actor_id uuid not null references public.accounts(id),
  verdict text not null check(verdict in ('approved','dismissed','suspended','revoked','restored','merged')),
  reason text not null check(length(btrim(reason)) between 1 and 1500),
  merge_target_id uuid references public.contributions(increment_id),
  standing_changes jsonb not null default '[]',
  created_at timestamptz not null default clock_timestamp()
);
create index contribution_review_actions_case on public.contribution_review_actions(case_id,created_at desc,id);

create table public.profile_works (
  account_id uuid not null references public.accounts(id) on delete cascade,
  work_id uuid not null references public.works(id) on delete cascade,
  primary key(account_id,work_id)
);
create table public.curation_applications (
  account_id uuid not null references public.accounts(id) on delete cascade,
  intent_key uuid not null,
  proposal text not null check(length(btrim(proposal)) between 1 and 1500),
  submitted_at timestamptz not null default clock_timestamp(),
  primary key(account_id,intent_key)
);

create view public.s7_candidate_versions with (security_invoker=true) as
select v.id as version_id,v.work_id,v.author_id,v.seq,
  case v.stamp_code when 'fiction' then 'fiction' when 'personal_recipe' then 'kitchen' else 'local' end as direction,
  case v.stamp_code when 'personal_recipe' then
    case when jsonb_typeof(v.body#>'{recipe,ingredientAmounts}')='array'
      and jsonb_typeof(v.body#>'{recipe,steps}')='array'
      then jsonb_array_length(v.body#>'{recipe,ingredientAmounts}')>0 and jsonb_array_length(v.body#>'{recipe,steps}')>0
      else false end
    when 'sourced_fact' then f.version_id is not null
    when 'fiction' then v.content_kind='original' or exists(select 1 from public.reference_edges e
      where e.from_version_id=v.id and e.kind=v.content_kind and e.state='active')
    else true end as complete,
  (f.version_id is not null and f.approved_by is null) as fact_pending
from public.content_versions v join public.works w on w.id=v.work_id and w.owner_id=v.author_id
join public.use_objects u on u.host_work_id=w.id and u.kind='single'
left join public.local_fact_editions f on f.version_id=v.id
where v.author_kind='human' and not v.is_ai and v.source_version_id is null
  and ((w.published_at is not null and exists(select 1 from public.sentence_grants g where g.use_object_id=u.id
       and g.sentence_version_id=v.id and g.purpose='display')) or
       (f.approved_by is null and f.version_id is not null and w.state in ('private','published')))
  and ((v.stamp_code='fiction' and (v.content_kind='original' or
    (v.content_kind in ('reply','challenge','comment') and btrim(coalesce(v.body->>'reason',''))<>'')))
    or (v.stamp_code in ('personal_recipe','sourced_fact') and v.content_kind='original'));

do $permissions$
declare relation_name text;
declare role_name text;
begin
  foreach relation_name in array array['contribution_editors','local_fact_editions','contributions','representative_works',
    'contribution_evidence','contribution_standings','contribution_reviews','contribution_review_actions','profile_works',
    'curation_applications','s7_candidate_versions'] loop
    if relation_name<>'s7_candidate_versions' then execute format('alter table public.%I enable row level security',relation_name); end if;
    execute format('revoke all on public.%I from public',relation_name);
    foreach role_name in array array['anon','authenticated'] loop
      if exists(select 1 from pg_roles where rolname=role_name) then
        execute format('revoke all on public.%I from %I',relation_name,role_name);
      end if;
    end loop;
  end loop;
end
$permissions$;
