-- booking functions
--
-- book_appointment: the one write path for patients. SECURITY DEFINER is
-- deliberate here: patients hold no INSERT grant on patients, appointments or
-- patient_queues, so they cannot set their own status, backdate a booking or
-- skip the queue row. The function derives the caller from auth.uid() (never
-- from an argument), validates every input, and writes the three rows in one
-- transaction. Overlaps are refused by the appointments_no_overlap exclusion
-- constraint, which is race-free under concurrent bookings.
--
-- Errors are raised with errcode P0001 and a stable machine code as the
-- message (SLOT_TAKEN, RATE_LIMITED, ...); the frontend maps codes to text.

create function public.book_appointment(
  p_full_name    text,
  p_gender       text,
  p_phone_number text,
  p_service_type text,
  p_schedule     text,
  p_employee_id  bigint
) returns public.appointments
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_uid        text := auth.uid();
  v_full_name  text := btrim(coalesce(p_full_name, ''));
  v_phone      text := btrim(coalesce(p_phone_number, ''));
  v_service    text := btrim(coalesce(p_service_type, ''));
  v_starts     timestamptz;
  v_patient_id bigint;
  v_recent     integer;
  v_row        public.appointments;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;

  if length(v_full_name) not between 1 and 100 then
    raise exception 'INVALID_FULL_NAME' using errcode = 'P0001';
  end if;
  if p_gender is null or p_gender not in ('M', 'F') then
    raise exception 'INVALID_GENDER' using errcode = 'P0001';
  end if;
  if length(v_phone) not between 1 and 13 then
    raise exception 'INVALID_PHONE_NUMBER' using errcode = 'P0001';
  end if;
  if length(v_service) not between 1 and 100 then
    raise exception 'INVALID_SERVICE_TYPE' using errcode = 'P0001';
  end if;

  -- "YYYY-MM-DD HH:mm" in clinic wall-clock time (Asia/Jakarta).
  if p_schedule is null or p_schedule !~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$' then
    raise exception 'INVALID_SCHEDULE' using errcode = 'P0001';
  end if;
  begin
    v_starts := (p_schedule::timestamp) at time zone 'Asia/Jakarta';
  exception when others then
    raise exception 'INVALID_SCHEDULE' using errcode = 'P0001';
  end;
  if v_starts <= now() then
    raise exception 'SCHEDULE_IN_PAST' using errcode = 'P0001';
  end if;

  perform 1 from public.employees e where e.id = p_employee_id and e.is_active;
  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- Laravel ThrottleAppointmentCreation: 10 bookings per user per hour.
  select count(*) into v_recent
    from public.appointments a
   where a.owner_id = v_uid and a.created_at > now() - interval '1 hour';
  if v_recent >= 10 then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;

  insert into public.patients (owner_id, full_name, gender, phone_number)
       values (v_uid, v_full_name, p_gender, v_phone)
  on conflict (owner_id, full_name, gender, phone_number)
    do update set updated_at = now()
  returning id into v_patient_id;

  begin
    insert into public.appointments
      (owner_id, patient_id, employee_id, service_type, scheduled_at, ends_at, status)
    values
      (v_uid, v_patient_id, p_employee_id, v_service, v_starts, v_starts + interval '60 minutes', 'requested')
    returning * into v_row;
  exception when exclusion_violation then
    raise exception 'SLOT_TAKEN' using errcode = 'P0001';
  end;

  insert into public.patient_queues (appointment_id, status) values (v_row.id, 'waiting');

  return v_row;
end
$$;

revoke execute on function public.book_appointment(text, text, text, text, text, bigint) from public, anon;
grant execute on function public.book_appointment(text, text, text, text, text, bigint) to authenticated;

-- staff_update_appointment: SECURITY INVOKER, so the staff RLS policies on
-- appointments and patient_queues decide what the caller may change. It only
-- adds atomicity: the queue status mirrors the appointment status, exactly
-- as Laravel's AppointmentController::update did.
create function public.staff_update_appointment(
  p_id     bigint,
  p_status text,
  p_notes  text default null
) returns public.appointments
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_queue text;
  v_row   public.appointments;
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = 'P0001';
  end if;

  v_queue := case p_status
    when 'requested'       then 'waiting'
    when 'confirmed'       then 'waiting'
    when 'in_consultation' then 'in_consultation'
    when 'completed'       then 'completed'
    when 'cancelled'       then 'cancelled'
    when 'rejected'        then 'cancelled'
  end;
  if v_queue is null then
    raise exception 'INVALID_STATUS' using errcode = 'P0001';
  end if;
  if p_notes is not null and length(p_notes) > 1000 then
    raise exception 'INVALID_NOTES' using errcode = 'P0001';
  end if;

  begin
    update public.appointments a
       set status = p_status,
           notes  = coalesce(p_notes, a.notes)
     where a.id = p_id
    returning * into v_row;
  exception when exclusion_violation then
    raise exception 'SLOT_TAKEN' using errcode = 'P0001';
  end;
  if v_row.id is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;

  insert into public.patient_queues (appointment_id, status)
       values (p_id, v_queue)
  on conflict (appointment_id) do update set status = excluded.status;

  return v_row;
end
$$;

revoke execute on function public.staff_update_appointment(bigint, text, text) from public, anon;
grant execute on function public.staff_update_appointment(bigint, text, text) to authenticated;
