-- Notifications (Web Push) and "Where are you?" requests.
--
-- push_subscriptions: where to send a device's notifications (the browser's push address and its public keys).
-- Only the server reads or writes it. Notifications carry short general text only ("Someone in your Nest
-- checked in"); names and family content stay end-to-end encrypted in the app.
create table public.push_subscriptions (
  endpoint    text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
  user_id     text not null,
  p256dh      text not null check (length(p256dh) <= 200),
  auth        text not null check (length(auth) <= 100),
  created_at  timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;

-- A daily limit on notifications each person can trigger.
alter table public.usage_counters drop constraint usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check check (kind in ('ai', 'invite', 'push'));

-- LocationAsk: a parent asks a kid's phone to share where it is (fields: { kidId }).
alter table public.records drop constraint records_model_check;
alter table public.records add constraint records_model_check check (model in (
  'Member', 'KeyEnvelope', 'Invite', 'Device', 'DeviceGrant', 'Message', 'Entry', 'Event',
  'Announcement', 'Reaction', 'GameMove', 'Signal', 'Recap', 'RecapConsent',
  'ListItem', 'ListDone', 'MealPlan', 'CheckIn', 'Capsule', 'Chore', 'ChoreDone', 'KidRule', 'Location', 'LocationAsk'));
create policy "records_insert_location_ask" on public.records as restrictive for insert to authenticated
  with check (
    records.model <> 'LocationAsk' or (
      records.vis = 'family' and records.fields ? 'kidId'
      and exists (select 1 from public.nests n where n.id = records.nest_id and (select auth.uid()) = any (n.parents)))
  );
