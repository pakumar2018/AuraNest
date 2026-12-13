-- A time capsule opens at midnight in the family's own time zone, not at midnight UTC.
-- The parent's device sends its UTC offset (in minutes) when sealing; the server works out "today" there.
alter table public.capsule_keys add column tz_minutes integer not null default 0
  check (tz_minutes between -720 and 840);
