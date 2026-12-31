-- Admission calling module. Every object is prefixed admission_ so it can sit
-- beside the existing feedback tables. Safe to run more than once.
-- Run in: Supabase dashboard > SQL Editor.

create table if not exists public.admission_settings (
  id int primary key default 1 check (id = 1),
  institute_name text not null default '',
  greeting text not null default 'Hello, {greeting}! I''m an AI admission assistant calling on behalf of {institute} regarding admissions for the upcoming academic year. Am I speaking with {student}?',
  -- Verified facts, by topic. The AI may only quote what is written here.
  knowledge jsonb not null default '{}'::jsonb,
  voice text not null default 'ishita',
  call_start_hour int not null default 9 check (call_start_hour between 0 and 23),
  call_end_hour int not null default 20 check (call_end_hour between 1 and 24),
  max_concurrent_calls int not null default 2 check (max_concurrent_calls between 1 and 10),
  updated_at timestamptz not null default now()
);
insert into public.admission_settings (id, institute_name) values (1, 'Vignan College') on conflict do nothing;

create table if not exists public.admission_uploads (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  total_rows int not null,
  added_rows int not null default 0,
  duplicate_rows int not null default 0,
  rejected jsonb not null default '[]'::jsonb,
  uploaded_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.admission_leads (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid references public.admission_uploads(id) on delete set null,
  dedupe_key text not null unique,
  student_name text not null,
  parent_name text,
  student_phone text,
  parent_phone text,
  extra jsonb not null default '{}'::jsonb,
  -- Filled in from the conversation
  lead_status text not null default 'new' check (lead_status in
    ('new','interested','follow_up','callback','not_interested','wrong_number','do_not_call','unreachable')),
  interest_level text check (interest_level in ('hot','warm','cold')),
  preferred_language text,
  respondent_type text,
  qualification text,
  admission_interest text,
  preferred_course text,
  intermediate_percentage text,
  entrance_exam text,
  entrance_rank text,
  preferred_location text,
  queries jsonb not null default '[]'::jsonb,
  campus_visit boolean,
  wants_counsellor boolean,
  whatsapp_consent boolean,
  follow_up_required boolean not null default false,
  follow_up_note text,
  callback_at timestamptz,
  last_summary text,
  last_call_at timestamptz,
  last_call_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (student_phone is not null or parent_phone is not null)
);
create index if not exists admission_leads_status_idx on public.admission_leads (lead_status, created_at desc);
create index if not exists admission_leads_created_idx on public.admission_leads (created_at desc);

create table if not exists public.admission_calls (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.admission_leads(id) on delete cascade,
  phone text not null,
  target text not null check (target in ('student','parent')),
  status text not null default 'queued' check (status in
    ('queued','dialing','in_progress','completed','no_answer','busy','failed','cancelled')),
  exotel_sid text unique,
  language text,
  duration_seconds int,
  summary text,
  analysis jsonb,
  error text,
  requested_by uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);
create index if not exists admission_calls_lead_idx on public.admission_calls (lead_id, created_at desc);
-- A person can never have two calls in flight, even if Call is pressed twice.
create unique index if not exists admission_calls_one_active_idx on public.admission_calls (lead_id)
  where status in ('queued','dialing','in_progress');

create table if not exists public.admission_messages (
  call_id uuid not null references public.admission_calls(id) on delete cascade,
  seq int not null,
  role text not null check (role in ('assistant','user')),
  text text not null,
  language text,
  interrupted boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (call_id, seq)
);

-- Numbers that asked not to be called again. Survives lead re-uploads.
create table if not exists public.admission_suppressions (
  phone text primary key,
  created_at timestamptz not null default now()
);

-- Only the server (secret key) touches these tables. RLS on with no policies
-- blocks the browser key and ordinary signed-in users.
alter table public.admission_settings enable row level security;
alter table public.admission_uploads enable row level security;
alter table public.admission_leads enable row level security;
alter table public.admission_calls enable row level security;
alter table public.admission_messages enable row level security;
alter table public.admission_suppressions enable row level security;
grant all on public.admission_settings, public.admission_uploads, public.admission_leads,
  public.admission_calls, public.admission_messages, public.admission_suppressions to service_role;

notify pgrst, 'reload schema';
