alter table public.reference_edges drop constraint reference_edges_kind_check,
  add constraint reference_edges_kind_check check(kind in ('reply','comment','challenge','repost','reproduction','adaptation'));

-- 0016's multi-column check was given an implicit name by PostgreSQL.
do $$
declare old_fields_check text;
begin
  select c.conname into strict old_fields_check from pg_constraint c join pg_attribute a
    on a.attrelid=c.conrelid and a.attnum=any(c.conkey) and a.attname='envelope_fields'
  where c.conrelid='public.operation_intents'::regclass and c.contype='c';
  execute format('alter table public.operation_intents drop constraint %I',old_fields_check);
end $$;

alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check(operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report','create_duo','publish_duo',
     'set_grant','withdraw_grants','editorial_request','editorial_resolve','ai_budget_update','ai_request',
     'create_shrine','publish_shrine','export','kitchen_vote','kitchen_claim','photo_upload','photo_grant','photo_withdraw')),
  add constraint operation_intents_envelope_fields_check check (envelope_fields is null or
    (state='failed' and jsonb_typeof(envelope_fields)='object' and
     ((operation='export' and error_code='EXPORT_ENVELOPE') or
      (operation in ('publish','version') and error_code in ('RECIPE_AMOUNT_REQUIRED','RECIPE_INGREDIENT_REQUIRED','RECIPE_STEP_REQUIRED')))));

-- S5 recipes have printable ingredient strings. New records also retain the
-- separately entered ingredient names and amounts for editing and recalc.
alter table public.content_versions add constraint kitchen_recipe_amounts check (
  not coalesce((body->'recipe') ? 'ingredientAmounts',false) or (
    stamp_code='personal_recipe' and jsonb_typeof(body#>'{recipe,result}')='string' and
    (body#>>'{recipe,result}') ~ '[^[:space:]]' and jsonb_typeof(body#>'{recipe,ingredientAmounts}')='array' and
    jsonb_array_length(body#>'{recipe,ingredientAmounts}')=jsonb_array_length(body#>'{recipe,ingredients}') and
    jsonb_array_length(body#>'{recipe,ingredientAmounts}')=jsonb_array_length(jsonb_path_query_array(body,
      '$.recipe.ingredientAmounts[*] ? (@.name.type() == "string" && @.name like_regex "[^[:space:]]" &&
        @.amount.type() == "string" && @.amount like_regex "[^[:space:]]")'))
  ) is true
);

create table public.kitchen_wishes (
  id uuid primary key default gen_random_uuid(),
  source_work_id uuid not null,
  source_version_id uuid not null,
  dish text not null check(length(btrim(dish)) between 1 and 160),
  foreign key(source_work_id,source_version_id) references public.content_versions(work_id,id),
  unique(source_version_id,dish)
);
create index kitchen_wishes_work on public.kitchen_wishes(source_work_id,source_version_id);
create table public.kitchen_votes (
  wish_id uuid not null references public.kitchen_wishes(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  primary key(wish_id,account_id)
);
create index kitchen_votes_account on public.kitchen_votes(account_id);
create table public.kitchen_claims (
  id uuid primary key default gen_random_uuid(),
  wish_id uuid not null references public.kitchen_wishes(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  recipe_work_id uuid unique,
  recipe_version_id uuid,
  unique(wish_id,account_id),
  foreign key(recipe_work_id,recipe_version_id) references public.content_versions(work_id,id) on delete set null,
  check ((recipe_work_id is null)=(recipe_version_id is null))
);
create index kitchen_claims_account on public.kitchen_claims(account_id);

-- Candidate evidence for S7. No judgment, score or representative-work row is written.
create view public.kitchen_reproduction_evidence with (security_invoker=true) as
select e.id as reference_id,e.kind,e.state,e.detail,r.author_id as cook_id,r.work_id as recipe_work_id,r.id as recipe_version_id,
  s.author_id as source_author_id,s.work_id as source_work_id,s.id as source_version_id,
  (s.author_id<>r.author_id) as different_author,
  r.body#>'{recipe,ingredientAmounts}' as ingredient_amounts,r.body#>'{recipe,steps}' as steps
from public.reference_edges e join public.content_versions r on r.id=e.from_version_id
join public.content_versions s on s.id=e.to_version_id
where e.kind in ('reproduction','adaptation') and r.stamp_code='personal_recipe' and (r.body->'recipe') ? 'ingredientAmounts';

alter table public.kitchen_wishes enable row level security;
alter table public.kitchen_votes enable row level security;
alter table public.kitchen_claims enable row level security;
revoke all on public.kitchen_wishes,public.kitchen_votes,public.kitchen_claims,public.kitchen_reproduction_evidence from public;
do $roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on public.kitchen_wishes,public.kitchen_votes,public.kitchen_claims,public.kitchen_reproduction_evidence from %I',role_name);
    end if;
  end loop;
end $roles$;
