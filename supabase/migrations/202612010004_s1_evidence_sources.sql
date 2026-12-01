-- A featured decision refers to the original version. A later remake or sourced addition
-- has its own stable work ID and version while credit still belongs to the canonical work.
alter table public.rank_evidence
  drop constraint rank_evidence_canonical_work_id_source_version_id_fkey,
  add column source_work_id uuid generated always as
    (case when source_kind = 'featured' then canonical_work_id else source_id end) stored,
  add constraint evidence_version_belongs_to_source
    foreign key (source_work_id, source_version_id) references public.content_versions(work_id, id),
  add constraint distinct_evidence_source
    check (source_kind = 'featured' or source_id <> canonical_work_id);

create index content_versions_author_work on public.content_versions(author_id, work_id);
