-- resources text search
--
-- Bedrock is not used, so the vector search from
-- 20261205105005_resources_and_vector_search is removed.
-- search_resources() matches a row when the whole query matches its full-text
-- vector (every field), or when one query word is trigram-similar to its title
-- or category, so "cemas" finds "kecemasan": the `simple` config has no
-- Indonesian stemmer. Title and category only, because summaries and content
-- are full of common words ("yang", "dan") that would match everything.
-- ~30 rows: the trigram comparison needs no index.

drop function public.match_resources(extensions.vector, integer);
alter table public.resources drop column embedding;
drop extension vector;

create extension if not exists pg_trgm with schema extensions;

alter table public.resources add column search_vector tsvector generated always as (
     setweight(to_tsvector('simple'::regconfig, title), 'A')
  || setweight(to_tsvector('simple'::regconfig, category), 'A')
  || setweight(to_tsvector('simple'::regconfig, summary), 'B')
  || setweight(to_tsvector('simple'::regconfig, content), 'C')
) stored;

create index resources_search_vector_idx on public.resources using gin (search_vector);

create function public.search_resources(
  query       text,
  match_count integer default 3
) returns table (
  id          bigint,
  slug        text,
  title       text,
  summary     text,
  category    text,
  source_name text,
  source_url  text,
  rank        double precision
)
  language sql stable
  set search_path = ''
as $$
  with input as (
    select left(btrim(coalesce(query, '')), 200) as q
  ), terms as (
    -- plainto_: the query is plain words; websearch operators would let a lone
    -- "-word" match every row.
    select plainto_tsquery('simple'::regconfig, i.q) as tsq,
           array(
             select w
               from regexp_split_to_table(lower(i.q), '[^[:alnum:]]+') as w
              where length(w) >= 3
              limit 8
           ) as words
      from input i
  ), scored as (
    select r.id, r.slug, r.title, r.summary, r.category, r.source_name, r.source_url,
           r.search_vector @@ t.tsq as text_hit,
           ts_rank(r.search_vector, t.tsq) as text_rank,
           coalesce((select max(extensions.word_similarity(w, r.title || ' ' || r.category))
                       from unnest(t.words) as w), 0) as title_similarity
      from public.resources r
     cross join terms t
  )
  select s.id, s.slug, s.title, s.summary, s.category, s.source_name, s.source_url,
         (2 * s.title_similarity + s.text_rank)::double precision as rank
    from scored s
   where s.text_hit or s.title_similarity >= 0.4
   order by rank desc, s.slug
   limit least(greatest(coalesce(match_count, 3), 1), 10)
$$;

revoke execute on function public.search_resources(text, integer) from public;
grant execute on function public.search_resources(text, integer) to anon, authenticated;
