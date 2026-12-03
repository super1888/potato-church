alter table public.recipe_media add column private_until timestamptz;
create index recipe_media_history_expiry on public.recipe_media(private_until)
  where state='ready' and private_until is not null;

create table public.recipe_media_attempt_days (
  account_id uuid not null references public.accounts(id) on delete cascade,
  utc_day date not null,
  attempts integer not null check(attempts>0),
  primary key(account_id,utc_day)
);

-- These keys must outlive the relational records and carry no image data.
create table public.recipe_media_deletions (
  object_key uuid primary key,
  media_id uuid not null,
  work_id uuid not null,
  generation integer not null default 1,
  delete_after timestamptz not null
);
create index recipe_media_deletions_due on public.recipe_media_deletions(delete_after,object_key);
create index recipe_media_deletions_media on public.recipe_media_deletions(media_id);
create index recipe_media_deletions_work on public.recipe_media_deletions(work_id);

create function public.queue_recipe_media_deletion() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
  insert into public.recipe_media_deletions(object_key,media_id,work_id,delete_after)
    values(old.object_key,old.id,old.work_id,case when old.state in ('processing','discarded')
      then greatest(clock_timestamp(),old.created_at+interval '2 minutes')
      else clock_timestamp() end)
    on conflict(object_key) do nothing;
  return old;
end;
$$;
create trigger recipe_media_queue_before_delete before delete on public.recipe_media
  for each row execute function public.queue_recipe_media_deletion();
create trigger recipe_media_queue_after_withdraw after update of state on public.recipe_media
  for each row when (old.state<>'withdrawn' and new.state='withdrawn')
  execute function public.queue_recipe_media_deletion();

create function public.apply_recipe_media_work_lifecycle() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
  if new.state in ('withdrawn','moderated') and old.state is distinct from new.state then
    update public.recipe_media set state='withdrawn',revision=revision+1
      where work_id=new.id and state='ready';
    update public.recipe_media set state='discarded' where work_id=new.id and state='processing';
  elsif new.current_version_id is distinct from old.current_version_id then
    update public.recipe_media set private_until=statement_timestamp()+interval '720 hours'
      where work_id=new.id and version_id=old.current_version_id and state='ready' and private_until is null;
  end if;
  return new;
end;
$$;
create trigger recipe_media_work_lifecycle after update of state,current_version_id on public.works
  for each row when (old.state is distinct from new.state or old.current_version_id is distinct from new.current_version_id)
  execute function public.apply_recipe_media_work_lifecycle();

-- The time of supersession was not recorded. Start a 30-day grace period for
-- existing old-version previews. Objects already withdrawn are immediately due.
update public.recipe_media m set state='withdrawn',revision=m.revision+1 from public.works w
  where w.id=m.work_id and w.state in ('withdrawn','moderated') and m.state='ready';
update public.recipe_media m set private_until=statement_timestamp()+interval '720 hours' from public.works w
  where w.id=m.work_id and w.current_version_id is distinct from m.version_id and m.state='ready';
insert into public.recipe_media_deletions(object_key,media_id,work_id,delete_after)
  select object_key,id,work_id,clock_timestamp() from public.recipe_media where state='withdrawn'
  on conflict(object_key) do nothing;

alter table public.recipe_media_attempt_days enable row level security;
alter table public.recipe_media_deletions enable row level security;
revoke all on public.recipe_media_attempt_days,public.recipe_media_deletions from public;
revoke all on function public.queue_recipe_media_deletion(),public.apply_recipe_media_work_lifecycle() from public;
do $roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on public.recipe_media_attempt_days,public.recipe_media_deletions from %I',role_name);
      execute format('revoke all on function public.queue_recipe_media_deletion(),public.apply_recipe_media_work_lifecycle() from %I',role_name);
    end if;
  end loop;
end $roles$;
