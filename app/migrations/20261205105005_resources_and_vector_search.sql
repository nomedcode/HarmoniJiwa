-- resources and vector search
--
-- Public educational articles plus their Cohere Embed Multilingual v3
-- document embeddings (1024 dimensions). Rows are written only by
-- scripts/ingest-resources.ts, which signs with AWS credentials (service_role);
-- visitors and signed-in users may only read.
-- Exact cosine search: ~30 rows need no HNSW/IVFFlat index.

create table public.resources (
  id           bigint generated always as identity primary key,
  slug         text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  title        text not null check (length(title) between 1 and 200),
  summary      text not null check (length(summary) between 1 and 600),
  content      text not null check (length(content) between 1 and 8000),
  category     text not null check (length(category) between 1 and 60),
  source_name  text not null check (length(source_name) between 1 and 200),
  source_url   text not null check (source_url ~ '^https://'),
  language     text not null default 'id' check (language in ('id', 'en')),
  content_hash text not null,
  embedding    extensions.vector(1024),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.resources enable row level security;

-- Public educational content: every row is meant to be readable.
create policy "resources_public_read" on public.resources for select
  to anon, authenticated using (true);

grant select on public.resources to anon, authenticated;

create trigger resources_touch before update on public.resources
  for each row execute function private.touch_updated_at();

create function public.match_resources(
  query_embedding extensions.vector(1024),
  match_count     integer default 3
) returns table (
  id          bigint,
  slug        text,
  title       text,
  summary     text,
  category    text,
  source_name text,
  source_url  text,
  similarity  double precision
)
  language sql stable
  set search_path = ''
as $$
  select r.id, r.slug, r.title, r.summary, r.category, r.source_name, r.source_url,
         1 - (r.embedding operator(extensions.<=>) query_embedding) as similarity
    from public.resources r
   where r.embedding is not null
   order by r.embedding operator(extensions.<=>) query_embedding
   limit least(greatest(coalesce(match_count, 3), 1), 10)
$$;

revoke execute on function public.match_resources(extensions.vector, integer) from public;
grant execute on function public.match_resources(extensions.vector, integer) to anon, authenticated;
