-- GoTrue scans some historical token columns into non-nullable Go strings.
-- Keep the official identity banned and touch only nullable token columns present in this installation.
do $$
declare token_column text;
begin
  for token_column in select column_name from information_schema.columns where table_schema='auth'
    and table_name='users' and is_nullable='YES' and data_type in ('text','character varying','character')
    and column_name in ('confirmation_token','recovery_token','email_change','email_change_token_new',
      'email_change_token_current','reauthentication_token','phone_change','phone_change_token')
  loop
    execute format('update auth.users set %1$I = $1 where id = $2 and %1$I is null',token_column)
      using '', '71d03000-0000-4000-9000-000000000001'::uuid;
  end loop;
end;
$$;

alter table public.operation_intents drop constraint operation_intents_operation_check,
  add constraint operation_intents_operation_check check(operation in
    ('publish','withdraw','rights','reply','version','reaction','settings','report','create_duo','publish_duo',
     'set_grant','withdraw_grants','editorial_request','editorial_resolve','ai_budget_update','ai_request',
     'create_shrine','publish_shrine'));

alter table public.content_versions drop constraint content_versions_content_kind_check,
  add constraint content_versions_content_kind_check check(content_kind in
    ('original','reply','comment','challenge','repost','duo','inscription','shrine','shrine_question',
    'shrine_response','shrine_translation','shrine_recipe','shrine_fact')),
  drop constraint official_ai_identity,
  add constraint official_ai_identity check (
    ((author_kind='official_ai')=is_ai) and ((author_id='71d03000-0000-4000-9000-000000000001')=is_ai)
    and ((content_kind in ('inscription','shrine_response','shrine_translation','shrine_recipe','shrine_fact'))=is_ai)
  ),
  add constraint shrine_provenance check (content_kind not in ('shrine_response','shrine_translation','shrine_recipe','shrine_fact') or
    ((credit='土豆神' and provenance ?& array['use_object_id','inputs','independent']
      and jsonb_typeof(provenance->'independent')='boolean'
      and ((provenance->'independent')='false' or content_kind in ('shrine_recipe','shrine_fact'))
      and source_version_id is not null and provenance->'inputs'->0->>'sentence_version_id'=source_version_id::text
      and jsonb_typeof(provenance->'use_object_id')='string'
      and (provenance->>'use_object_id') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and jsonb_typeof(provenance->'inputs')='array' and jsonb_array_length(provenance->'inputs')=1
      and jsonb_path_exists(provenance,'$.inputs[0] ? (@.ai_submit_revision.type() == "number" &&
         @.ai_submit_revision >= 1 && @.ai_submit_revision <= 2147483647 &&
         @.ai_submit_revision == @.ai_submit_revision.floor())')
      and stamp_code=case content_kind when 'shrine_recipe' then 'ai_recipe' when 'shrine_fact' then 'sourced_fact' else 'fiction' end
    ) is true)),
  drop constraint content_version_payload,
  add constraint content_version_payload check (case
    when content_kind='duo' then body='{}'::jsonb
    when content_kind='shrine' then body='{}'::jsonb and stamp_code='fiction' and source_version_id is null
    when content_kind='original' and stamp_code='fiction' and author_kind='human' then
      body ?& array['subject','reason','conclusion'] and jsonb_typeof(body->'subject')='string' and btrim(body->>'subject')<>''
      and jsonb_typeof(body->'reason')='string' and btrim(body->>'reason')<>''
      and jsonb_typeof(body->'conclusion')='string' and btrim(body->>'conclusion')<>''
    when content_kind='original' then true
    when content_kind in ('inscription','shrine_question','shrine_response','shrine_translation','shrine_recipe','shrine_fact') then
      (jsonb_typeof(body->'text')='string' and (body->>'text') ~ '[^[:space:]]' and case content_kind
        when 'shrine_question' then stamp_code='fiction' and source_version_id is null and body->>'mode' in ('response','translation','recipe','fact')
          and jsonb_typeof(body->'conditions')='object'
        when 'shrine_recipe' then jsonb_typeof(body->'recipe')='object'
          and jsonb_typeof(body#>'{recipe,name}')='string' and btrim(body#>>'{recipe,name}')<>''
          and jsonb_typeof(body#>'{recipe,minutes}')='number' and (body#>>'{recipe,minutes}') ~ '^[1-9][0-9]*$'
          and jsonb_typeof(body#>'{recipe,servings}')='number' and (body#>>'{recipe,servings}') ~ '^[1-9][0-9]*$'
          and jsonb_typeof(body#>'{recipe,ingredients}')='array' and jsonb_array_length(body#>'{recipe,ingredients}')>0
          and jsonb_array_length(body#>'{recipe,ingredients}')=jsonb_array_length(jsonb_path_query_array(body,
            '$.recipe.ingredients[*] ? (@.type() == "string" && @ like_regex "[^[:space:]]")'))
          and jsonb_typeof(body#>'{recipe,steps}')='array' and jsonb_array_length(body#>'{recipe,steps}')>0
          and jsonb_array_length(body#>'{recipe,steps}')=jsonb_array_length(jsonb_path_query_array(body,
            '$.recipe.steps[*] ? (@.type() == "string" && @ like_regex "[^[:space:]]")'))
        when 'shrine_fact' then jsonb_typeof(body->'claims')='array' and jsonb_array_length(body->'claims')>0
          and jsonb_array_length(body->'claims')=jsonb_array_length(jsonb_path_query_array(body,
            '$.claims[*] ? (@.sourceId.type() == "string" && @.sourceId like_regex "[^[:space:]]" &&
              @.text.type() == "string" && @.text like_regex "[^[:space:]]")'))
        else true end) is true
    else body ? 'text' and jsonb_typeof(body->'text')='string' and btrim(body->>'text')<>''
      and (content_kind not in ('reply','challenge') or
        (body ? 'reason' and jsonb_typeof(body->'reason')='string' and btrim(body->>'reason')<>''))
  end);
