-- clinic schema
--
-- Port of the Laravel tables (employees, patients, appointments,
-- patient_queues). Patients never write these tables directly: bookings go
-- through public.book_appointment() (next migration), staff changes through
-- public.staff_update_appointment() or a staff-only DELETE.

-- Psychiatrists offered by the booking form -------------------------------
create table public.employees (
  id         bigint generated always as identity primary key,
  full_name  varchar(100) not null,
  role       varchar(50)  not null default 'Psychiatrist',
  is_active  boolean      not null default true,
  created_at timestamptz  not null default now(),
  updated_at timestamptz  not null default now()
);

alter table public.employees enable row level security;

create policy "employees_select_active_or_staff" on public.employees for select
  to authenticated using (is_active or (select public.is_staff()));

grant select on public.employees to authenticated;

create trigger employees_touch before update on public.employees
  for each row execute function private.touch_updated_at();

-- Reference data (the clinic's one psychiatrist), not demo patients.
insert into public.employees (full_name, role) values ('dr. John Doe, Sp.KJ', 'Psychiatrist');

-- Patient details given at booking time ------------------------------------
create table public.patients (
  id           bigint generated always as identity primary key,
  owner_id     text not null default auth.uid() references auth."user"(id) on delete cascade,
  full_name    varchar(100) not null check (length(btrim(full_name)) > 0),
  gender       char(1)      not null check (gender in ('M', 'F')),
  phone_number varchar(13)  not null check (length(btrim(phone_number)) > 0),
  created_at   timestamptz  not null default now(),
  updated_at   timestamptz  not null default now(),
  -- Laravel's Patient::firstOrCreate on these four columns.
  unique (owner_id, full_name, gender, phone_number)
);

alter table public.patients enable row level security;

create policy "patients_select_own_or_staff" on public.patients for select
  to authenticated using (owner_id = (select auth.uid()) or (select public.is_staff()));

grant select on public.patients to authenticated;

create trigger patients_touch before update on public.patients
  for each row execute function private.touch_updated_at();

-- Appointments ---------------------------------------------------------------
create table public.appointments (
  id           bigint generated always as identity primary key,
  owner_id     text   not null references auth."user"(id) on delete cascade,
  patient_id   bigint not null references public.patients(id) on delete cascade,
  employee_id  bigint not null references public.employees(id) on delete restrict,
  service_type varchar(100) not null,
  scheduled_at timestamptz  not null,
  ends_at      timestamptz  not null,
  status       varchar(20)  not null default 'requested'
    check (status in ('requested', 'confirmed', 'in_consultation', 'completed', 'cancelled', 'rejected')),
  notes        text check (notes is null or length(notes) <= 1000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_at > scheduled_at),
  -- One psychiatrist, one session at a time. Replaces Laravel's
  -- lockForUpdate() overlap check and holds under concurrent bookings.
  constraint appointments_no_overlap exclude using gist (
    employee_id with =,
    tstzrange(scheduled_at, ends_at) with &&
  ) where (status not in ('cancelled', 'rejected'))
);

create index appointments_owner_scheduled_idx on public.appointments (owner_id, scheduled_at desc);
create index appointments_employee_scheduled_idx on public.appointments (employee_id, scheduled_at);
create index appointments_patient_idx on public.appointments (patient_id);

alter table public.appointments enable row level security;

create policy "appointments_select_own_or_staff" on public.appointments for select
  to authenticated using (owner_id = (select auth.uid()) or (select public.is_staff()));
create policy "appointments_update_staff" on public.appointments for update
  to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "appointments_delete_staff" on public.appointments for delete
  to authenticated using ((select public.is_staff()));

grant select, delete on public.appointments to authenticated;
grant update (status, notes) on public.appointments to authenticated;

create trigger appointments_touch before update on public.appointments
  for each row execute function private.touch_updated_at();

-- Queue rows mirror the appointment status ----------------------------------
create table public.patient_queues (
  id             bigint generated always as identity primary key,
  appointment_id bigint not null unique references public.appointments(id) on delete cascade,
  status         varchar(20) not null default 'waiting'
    check (status in ('waiting', 'in_consultation', 'completed', 'cancelled')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index patient_queues_status_idx on public.patient_queues (status);

alter table public.patient_queues enable row level security;

create policy "patient_queues_select_staff" on public.patient_queues for select
  to authenticated using ((select public.is_staff()));
create policy "patient_queues_insert_staff" on public.patient_queues for insert
  to authenticated with check ((select public.is_staff()));
create policy "patient_queues_update_staff" on public.patient_queues for update
  to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));

grant select on public.patient_queues to authenticated;
grant insert (appointment_id, status), update (status) on public.patient_queues to authenticated;

create trigger patient_queues_touch before update on public.patient_queues
  for each row execute function private.touch_updated_at();
