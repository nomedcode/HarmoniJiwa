-- resources_vector_search
--
-- Vector search for the Harmoni Assistant, with Azure OpenAI
-- text-embedding-3-small embeddings requested at 1024 dimensions. This is a
-- forward-only restore of what 20261205160857_resources_text_search dropped;
-- search_resources() stays as the fallback when embedding fails or finds
-- nothing close enough.
--
-- embedding is written only by scripts/ingest-resources.ts (service_role).
-- Exact cosine search: a few dozen rows need no HNSW index (add one past
-- ~1,000 rows).
--
-- assistant_requests + consume_assistant_quota(): a per-user limit on chat
-- requests, checked by /api/assistant before it calls Azure. Rows hold only
-- who and when, never the message.

create extension if not exists "vector" with schema extensions cascade;

alter table public.resources add column embedding extensions.vector(1024);

create function public.match_resources(
  query_embedding extensions.vector(1024),
  match_count     integer default 3,
  min_similarity  double precision default 0
) returns table (
  id          bigint,
  slug        text,
  title       text,
  summary     text,
  content     text,
  category    text,
  source_name text,
  source_url  text,
  similarity  double precision
)
  language sql stable
  set search_path = ''
as $$
  select s.id, s.slug, s.title, s.summary, s.content, s.category, s.source_name, s.source_url, s.similarity
    from (
      select r.*, 1 - (r.embedding operator(extensions.<=>) query_embedding) as similarity
        from public.resources r
       where r.embedding is not null
    ) s
   where s.similarity >= coalesce(min_similarity, 0)
   order by s.similarity desc, s.slug
   limit least(greatest(coalesce(match_count, 3), 1), 10)
$$;

revoke execute on function public.match_resources(extensions.vector, integer, double precision) from public, anon;
grant execute on function public.match_resources(extensions.vector, integer, double precision) to authenticated;

create table public.assistant_requests (
  id         bigint generated always as identity primary key,
  user_id    text not null references auth."user"(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index assistant_requests_user_created_idx on public.assistant_requests (user_id, created_at desc);

-- RLS on with no policies and no grants: only consume_assistant_quota() touches it.
alter table public.assistant_requests enable row level security;
revoke all on public.assistant_requests from public, anon, authenticated;

-- SECURITY DEFINER: callers hold no grant on assistant_requests. The caller is
-- auth.uid(), never an argument. Errors use the book_appointment codes.
create function public.consume_assistant_quota() returns integer
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_uid    text := auth.uid();
  v_limit  constant integer := 20;
  v_recent integer;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;

  -- One caller at a time per user, so parallel requests cannot both pass.
  perform pg_advisory_xact_lock(hashtext('assistant_quota:' || v_uid));

  delete from public.assistant_requests
   where user_id = v_uid and created_at < now() - interval '1 day';

  select count(*) into v_recent
    from public.assistant_requests
   where user_id = v_uid and created_at > now() - interval '1 hour';
  if v_recent >= v_limit then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;

  insert into public.assistant_requests (user_id) values (v_uid);
  return v_limit - v_recent - 1;
end
$$;

revoke execute on function public.consume_assistant_quota() from public, anon;
grant execute on function public.consume_assistant_quota() to authenticated;
