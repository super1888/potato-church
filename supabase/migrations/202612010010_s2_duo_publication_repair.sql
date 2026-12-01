-- Serialize the one-time repair with publication, grant changes and editorial decisions.
-- Normal reads remain available. Publication writers lock the host before recording their selection.
lock table public.works in exclusive mode;
lock table public.reference_edges in share mode;

-- Keep candidates, previous selections, timestamps, grants and receipts for the participants.
-- A later grant withdrawal only redacts a line: it does not change who authored the published pair.
with repaired as (
  update public.works w
  set state='private', revision=w.revision+1
  from public.use_objects u
  where u.host_work_id=w.id and u.kind='duo' and w.state='published'
    and not (
      with recursive selected as (
        select part.sentence_version_id as id,v.author_id,part.position
        from public.publication_parts selected_part
        join public.work_parts part using (container_version_id,position)
        join public.content_versions v on v.id=part.sentence_version_id
        where selected_part.use_object_id=u.id and selected_part.container_version_id=w.current_version_id
      ), edges as (
        select e.from_version_id as a,e.to_version_id as b
        from public.reference_edges e
        join selected a on a.id=e.from_version_id
        join selected b on b.id=e.to_version_id
        where e.state='active'
      ), reachable(id) as (
        (select id from selected order by position limit 1)
        union
        select case when e.a=r.id then e.b else e.a end
        from reachable r join edges e on r.id in (e.a,e.b)
      )
      select count(distinct author_id)=2 and count(*)=(select count(*) from reachable)
      from selected
    )
  returning u.id
)
update public.use_objects u set revision=u.revision+1 from repaired where u.id=repaired.id;
