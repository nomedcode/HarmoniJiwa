-- assistant_global_cap
--
-- Sign-up is open and email verification is off (amplify.jsonc), so the
-- per-user limit alone lets a script mint accounts and spend Azure credit
-- without bound. Add a ceiling across all users, and prune every user's old
-- rows (not only the caller's) so inactive users' rows do not linger.

create index assistant_requests_created_idx on public.assistant_requests (created_at);

create or replace function public.consume_assistant_quota() returns integer
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_uid          text := auth.uid();
  v_limit        constant integer := 20;
  v_global_limit constant integer := 300;
  v_recent       integer;
  v_all          integer;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;

  -- One caller at a time across all users, so parallel requests cannot pass
  -- either limit together. Each call holds it for a few index lookups.
  perform pg_advisory_xact_lock(hashtext('assistant_quota'));

  delete from public.assistant_requests where created_at < now() - interval '1 day';

  select count(*) into v_all
    from public.assistant_requests
   where created_at > now() - interval '1 hour';
  if v_all >= v_global_limit then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;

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
