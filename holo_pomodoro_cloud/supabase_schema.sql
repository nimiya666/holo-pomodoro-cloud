-- Holo Pomodoro Web database schema for Supabase
-- Supabase Dashboard -> SQL Editor -> New query -> paste this -> Run

create table if not exists public.pomodoro_sessions (
  id bigserial primary key,
  event_id text not null unique,
  device_id text not null,
  started_at bigint not null,
  ended_at bigint not null,
  duration_minutes integer not null check (duration_minutes > 0),
  mode integer not null,
  timezone text not null default 'Asia/Shanghai',
  created_at_unix bigint not null,
  inserted_at timestamptz not null default now()
);

create index if not exists pomodoro_sessions_started_at_idx
  on public.pomodoro_sessions (started_at desc);

create index if not exists pomodoro_sessions_device_id_idx
  on public.pomodoro_sessions (device_id);
