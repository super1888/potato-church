-- A source row is one editorially verified claim in both response languages.
-- Corrections use a new id; existing immutable answers recheck their exact claim on every read.
create table public.authoritative_sources (
  id text primary key,
  topic text not null check (btrim(topic)<>''),
  locale text not null check (locale in ('zh','en')),
  title text not null check (btrim(title)<>''),
  url text not null check (url ~ '^https://[^/[:space:]]+/[^[:space:]]+$'),
  claim_zh text not null check (btrim(claim_zh)<>''),
  claim_en text not null check (btrim(claim_en)<>''),
  active boolean not null default true
);
create index authoritative_sources_active_topic on public.authoritative_sources(topic,locale) where active;
alter table public.authoritative_sources enable row level security;
revoke all on public.authoritative_sources from public;
do $roles$
declare browser_role text;
begin
  foreach browser_role in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=browser_role) then
      execute format('revoke all on public.authoritative_sources from %I',browser_role);
    end if;
  end loop;
end $roles$;

insert into public.authoritative_sources(id,topic,locale,title,url,claim_zh,claim_en) values
 ('nc-tomato','tomato-genus','en','NC State Extension · Solanum lycopersicum',
  'https://plants.ces.ncsu.edu/plants/solanum-lycopersicum/',
  '番茄（Solanum lycopersicum）属于茄科茄属（Solanum）。','Tomato (Solanum lycopersicum) belongs to the genus Solanum in the nightshade family (Solanaceae).'),
 ('nc-potato','potato-genus','en','NC State Extension · Solanum tuberosum',
  'https://plants.ces.ncsu.edu/plants/solanum-tuberosum/',
  '马铃薯（Solanum tuberosum）属于茄科茄属（Solanum）。','Potato (Solanum tuberosum) belongs to the genus Solanum in the nightshade family (Solanaceae).'),
 ('cas-tomato','tomato-name','zh','中国科学院植物研究所 · 植物智 · 番茄',
  'https://www.iplant.cn/info/Solanum%20lycopersicum?t=n',
  '番茄的学名为 Solanum lycopersicum。','The scientific name of tomato is Solanum lycopersicum.'),
 ('cas-potato','potato-name','zh','中国科学院植物研究所 · 植物智 · 马铃薯',
  'https://www.iplant.cn/info/Solanum%20tuberosum?t=n',
  '马铃薯的学名为 Solanum tuberosum。','The scientific name of potato is Solanum tuberosum.'),
 ('nc-tuber-soil','potato-soil','en','NC State Extension · Solanum tuberosum · Growing conditions',
  'https://plants.ces.ncsu.edu/plants/solanum-tuberosum/',
  '马铃薯适合在光照充足、排水良好的土壤中生长。','Potatoes grow best in full sun and well-drained soil.'),
 ('nc-green-potato','potato-green','en','NC State Extension · Solanum tuberosum · Edibility',
  'https://plants.ces.ncsu.edu/plants/solanum-tuberosum/',
  '土豆发绿的皮和芽可能含有茄碱，不应食用这些部位。','Green potato skin and sprouts can contain solanine. These parts should not be eaten.');

-- Only the four field names may be replayed with a missing-conditions receipt.
alter table public.operation_intents add column missing_fields text[]
  check (missing_fields is null or (operation='ai_request' and state='failed'
    and error_code='AI_RECIPE_MISSING_FIELDS' and cardinality(missing_fields)>0
    and missing_fields <@ array['ingredients','equipment','minutes','servings']::text[]));
