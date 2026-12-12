-- Family tools: the shared grocery list and meal plan, "Home safe" check-ins, time capsule letters,
-- chores and stars, and kids' location shared with parents. Everything stays end-to-end encrypted;
-- only what the server must check is kept outside the encryption (fields).
--
--   ListItem    a thing to buy                               payload: { text, qty? }
--   ListDone    "got it" for one item, by anyone             fields: { itemId }
--   MealPlan    the week's meal plan                         payload: { days: [{ day, meal }], made }
--   CheckIn     "I'm home safe", one tap                     payload: { place }
--   Capsule     a letter sealed until a date (parents)       fields: { openOn, forId }  payload: { title, sealed }
--   Chore       a job for a kid, worth stars (parents)       payload: { title, stars, forId, repeat }
--   ChoreDone   a kid ticks a chore for a day                fields: { choreId, day }
--   KidRule     a parent's switch for one kid (parents)      fields: { kidId, rule }   (on = the record exists)
--   Location    where a kid is; parents only, latest only    payload: { lat, lng, accuracy, at }

alter table public.records drop constraint records_model_check;
alter table public.records add constraint records_model_check check (model in (
  'Member', 'KeyEnvelope', 'Invite', 'Device', 'DeviceGrant', 'Message', 'Entry', 'Event',
  'Announcement', 'Reaction', 'GameMove', 'Signal', 'Recap', 'RecapConsent',
  'ListItem', 'ListDone', 'MealPlan', 'CheckIn', 'Capsule', 'Chore', 'ChoreDone', 'KidRule', 'Location'));

-- Added to the members' insert rule (restrictive: it must pass as well):
--   * only parents add chores, time capsules, kid rules and meal plans;
--   * a tick names what it ticks;
--   * a location is only ever for parents (and the kid who shares it).
create policy "records_insert_family_tools" on public.records as restrictive for insert to authenticated
  with check (
    (records.model not in ('Chore', 'Capsule', 'KidRule', 'MealPlan') or exists (
      select 1 from public.nests n where n.id = records.nest_id and (select auth.uid()) = any (n.parents)))
    and (records.model <> 'ListDone' or (records.vis = 'family' and records.fields ? 'itemId'))
    and (records.model <> 'ChoreDone' or (records.vis = 'family' and records.fields ? 'choreId' and records.fields ? 'day'))
    and (records.model <> 'Capsule' or (records.fields ? 'openOn' and records.fields ? 'forId'))
    and (records.model <> 'KidRule' or (records.vis = 'family' and records.fields ? 'kidId' and records.fields ? 'rule'))
    and (records.model <> 'Location' or records.vis = 'parents')
  );

-- One tick per item and per chore per day; one switch per kid and rule.
create unique index records_one_list_done_idx on public.records (nest_id, (fields ->> 'itemId')) where model = 'ListDone';
create unique index records_one_chore_done_idx on public.records (nest_id, owner_id, (fields ->> 'choreId'), (fields ->> 'day')) where model = 'ChoreDone';
create unique index records_one_kid_rule_idx on public.records (nest_id, (fields ->> 'kidId'), (fields ->> 'rule')) where model = 'KidRule';

-- ---------- Time capsule keys ----------
-- A capsule letter is locked twice: by the family's end-to-end encryption (so the server can't read it), and
-- inside that by a key the server keeps until the opening date (so nobody can open it early, not even with the
-- family's keys). The server alone holds only this inner key, never the family's, so it still can't read a letter.
-- Only the server reads or writes this table.
create table public.capsule_keys (
  capsule_id  uuid primary key references public.records (id) on delete cascade,
  nest_id     uuid not null references public.nests (id) on delete cascade,
  open_on     date not null,
  key         text not null,
  created_at  timestamptz not null default now()
);
alter table public.capsule_keys enable row level security;
