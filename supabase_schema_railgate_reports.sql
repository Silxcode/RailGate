-- Optional cross-device community gate reports for RailGate.
-- Static gate IDs such as bgm-first / osm_12345 are text, not UUIDs.
-- Apply this in the Supabase SQL editor, then set VITE_SUPABASE_URL and
-- VITE_SUPABASE_ANON_KEY in the frontend build.

create table if not exists public.railgate_gate_reports (
  id uuid primary key default gen_random_uuid(),
  gate_id text not null check (char_length(gate_id) between 1 and 80),
  status text not null check (status in ('open', 'closed')),
  device_id text,
  created_at timestamptz not null default now()
);

create index if not exists idx_railgate_reports_gate_time
  on public.railgate_gate_reports (gate_id, created_at desc);

create index if not exists idx_railgate_reports_time
  on public.railgate_gate_reports (created_at desc);

alter table public.railgate_gate_reports enable row level security;

drop policy if exists "RailGate recent reports are readable" on public.railgate_gate_reports;
create policy "RailGate recent reports are readable"
  on public.railgate_gate_reports for select
  using (created_at > now() - interval '1 day');

drop policy if exists "RailGate visitors can add reports" on public.railgate_gate_reports;
create policy "RailGate visitors can add reports"
  on public.railgate_gate_reports for insert
  with check (
    char_length(gate_id) between 1 and 80
    and status in ('open', 'closed')
    and created_at > now() - interval '5 minutes'
  );

grant select, insert on public.railgate_gate_reports to anon, authenticated;

-- Optional cleanup (enable pg_cron if available):
-- select cron.schedule('railgate-report-cleanup', '0 3 * * *',
--   $$ delete from public.railgate_gate_reports where created_at < now() - interval '7 days' $$);
