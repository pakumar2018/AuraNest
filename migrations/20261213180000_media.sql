-- Photos and videos (server/media.mjs). Every file is locked on the phone before upload, so wherever it is
-- stored, only scrambled bytes are kept. Only the server reads or writes these tables.

-- A daily limit on upload links each person can ask for.
alter table public.usage_counters drop constraint usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check check (kind in ('ai', 'invite', 'push', 'media'));

-- Where a Nest keeps its photos and videos, chosen by the parent who made the Nest:
--   'aura'  the Aura cloud (an S3 bucket), 1 GB per Nest; when full, the oldest files make room
--   'drive' that parent's Google Drive, in an "Aura Nest photos" folder. The Google permission covers only the
--           files Aura Nest creates (drive.file); its refresh token is kept encrypted with a server secret.
create table public.nest_storage (
  nest_id        uuid primary key references public.nests (id) on delete cascade,
  store          text not null default 'aura' check (store in ('aura', 'drive')),
  drive_token    text,          -- encrypted refresh token (AES-256-GCM, DRIVE_TOKEN_SECRET)
  drive_folder   text,
  updated_at     timestamptz not null default now()
);
alter table public.nest_storage enable row level security;

-- Every file in the Aura cloud, to count each Nest's space and remove the oldest when it's full.
create table public.media_objects (
  path        text primary key check (path like 'nests/%'),
  nest_id     uuid not null references public.nests (id) on delete cascade,
  owner_id    text not null,
  size        bigint not null check (size > 0),
  created_at  timestamptz not null default now()
);
create index media_objects_nest_idx on public.media_objects (nest_id, created_at);
alter table public.media_objects enable row level security;
