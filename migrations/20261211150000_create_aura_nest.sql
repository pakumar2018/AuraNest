-- Aura Nest: families ("Nests") and their end-to-end encrypted records.
--
-- Everything a family writes is encrypted on the device (src/crypto/nest-crypto.js) before it gets here.
-- The database only knows WHO may read a row (`readers`), never what it says. Row level security makes
-- sure it is only ever sent to those people:
--   * Family rows list every member, Parents-only rows list the parents (and a kid author), "Just me" lists one.
--   * Kids are never sent Parents-only rows, not even as ciphertext.
--   * Only the server code (server/nest-admin.mjs, as service_role) can add someone to a Nest.

-- ---------- Nests: a family space of up to 4 members ----------
create table public.nests (
  id          uuid primary key default gen_random_uuid(),
  owner_id    text not null default auth.uid() references auth."user"(id) on delete cascade,
  readers     text[] not null,              -- every member's user id
  parents     text[] not null,              -- parents only: they can invite and add kids
  payload     jsonb not null,               -- encrypted: the Nest's name and look
  created_at  timestamptz not null default now(),
  constraint nests_max_four check (cardinality(readers) <= 4),
  constraint nests_parents_are_members check (parents <@ readers)
);
create index nests_owner_idx on public.nests (owner_id);
create index nests_readers_idx on public.nests using gin (readers);

alter table public.nests enable row level security;

create policy "nests_select_members" on public.nests for select to authenticated
  using ((select auth.uid()) = owner_id or (select auth.uid()) = any (readers));
-- Anyone signed in can start a Nest, with only themselves in it.
create policy "nests_insert_own" on public.nests for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and readers = array[(select auth.uid())]
    and parents = array[(select auth.uid())]
  );
-- The creator can update the encrypted name/look (the column grant below allows nothing else).
create policy "nests_update_own" on public.nests for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

grant select on public.nests to authenticated;
grant insert (payload, readers, parents) on public.nests to authenticated;
grant update (payload) on public.nests to authenticated;

-- ---------- Records: every encrypted family item ----------
-- One table for all kinds (model): members' public keys, wrapped Nest keys, invites, devices and their
-- approvals, chat messages, journal entries, calendar events, announcements, reactions, game moves and
-- call set-up signals.
create table public.records (
  id          uuid primary key default gen_random_uuid(),   -- chosen by the device (sealed into the ciphertext)
  seq         bigint generated always as identity,          -- for "what's new since I last looked"
  model       text not null check (model in (
                'Member', 'KeyEnvelope', 'Invite', 'Device', 'DeviceGrant', 'Message', 'Entry', 'Event',
                'Announcement', 'Reaction', 'GameMove', 'Signal')),
  nest_id     uuid not null references public.nests (id) on delete cascade,
  owner_id    text not null default auth.uid() references auth."user"(id) on delete cascade,
  readers     text[] not null,
  vis         text check (vis in ('family', 'parents', 'me')),
  payload     jsonb,                                         -- encrypted content
  fields      jsonb not null default '{}'::jsonb,            -- non-secret routing fields (channel, kind, role, public key, ...)
  created_at  timestamptz not null default now()
);
create unique index records_seq_idx on public.records (seq);
create index records_nest_model_idx on public.records (nest_id, model, seq);
create index records_owner_idx on public.records (owner_id);
create index records_readers_idx on public.records using gin (readers);
-- Each member publishes ONE identity key per Nest, and can't change it (no column grant on fields).
-- So someone who signs in as a member on a new device can't add a key of their own: that device has to be
-- approved by one of the member's devices (a DeviceGrant), or it can open nothing.
create unique index records_one_member_key_idx on public.records (nest_id, owner_id) where model = 'Member';

alter table public.records enable row level security;

create policy "records_select_readers" on public.records for select to authenticated
  using ((select auth.uid()) = owner_id or (select auth.uid()) = any (readers));

-- A member may add a record to their own Nest, and may only address it to people in that Nest:
--   * "Just me" is readable by the author alone, and kids have no "Just me".
--   * "Parents only" is readable by parents (plus the author, so a kid can read their own entry).
--   * Only parents create invites.
create policy "records_insert_members" on public.records for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.nests n
      where n.id = records.nest_id
        and (select auth.uid()) = any (n.readers)
        and records.readers <@ n.readers
        and (records.vis is distinct from 'me'
             or ((select auth.uid()) = any (n.parents) and records.readers = array[(select auth.uid())]))
        and (records.vis is distinct from 'parents' or records.readers <@ (n.parents || (select auth.uid())))
        and (records.model <> 'Invite' or (select auth.uid()) = any (n.parents))
    )
  );
-- The author can re-encrypt their own record (for example a member updating their profile).
create policy "records_update_own" on public.records for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "records_delete_own" on public.records for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select on public.records to authenticated;
grant insert (id, model, nest_id, readers, vis, payload, fields) on public.records to authenticated;
grant update (payload) on public.records to authenticated;
grant delete on public.records to authenticated;

-- ---------- Dependents: kids' accounts, each linked to the parent who added them ----------
-- Kids sign in with a username a parent picks (unique across Aura Nest) on a device the parent paired.
-- Only the server creates or changes these rows; parents in the Nest and the kid can see them.
create table public.dependents (
  kid_id      text primary key references auth."user"(id) on delete cascade,
  username    text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,23}$'),
  parent_id   text not null references auth."user"(id) on delete cascade,
  nest_id     uuid not null references public.nests (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index dependents_parent_idx on public.dependents (parent_id);
create index dependents_nest_idx on public.dependents (nest_id);
alter table public.dependents enable row level security;
create policy "dependents_select_family" on public.dependents for select to authenticated
  using (
    (select auth.uid()) = kid_id
    or (select auth.uid()) = parent_id
    or exists (select 1 from public.nests n where n.id = dependents.nest_id and (select auth.uid()) = any (n.parents))
  );
grant select on public.dependents to authenticated;

-- ---------- Usage counters: daily limits kept by the server only ----------
-- kind 'ai' caps AI requests (cost guard-rail); kind 'invite' caps invite-code guesses.
-- No grants to anon or authenticated: members can't read or change them.
create table public.usage_counters (
  user_id  text not null,
  kind     text not null check (kind in ('ai', 'invite')),
  day      date not null,
  count    integer not null default 0,
  primary key (user_id, kind, day)
);
alter table public.usage_counters enable row level security;

-- ---------- whoami: lets the server confirm who a request comes from ----------
create function public.whoami() returns text
  language sql stable set search_path = ''
  as $$ select auth.uid() $$;
revoke execute on function public.whoami() from public, anon;
grant execute on function public.whoami() to authenticated;
