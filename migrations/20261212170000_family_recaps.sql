-- Family recaps with everyone's yes.
-- A parent asks for a recap of the week. Each member then answers for themselves: yes, with the Family journal
-- entries of theirs the AI may read, or no. The server's AI only makes the recap once every member of the Nest
-- has said yes (server/ai.mjs), and the recap itself is saved end-to-end encrypted like everything else.
--
--   Recap         fields: { from, to }                  payload: encrypted { summary } once it's made
--   RecapConsent  fields: { recapId, answer, entryIds }  one per member per recap (change = delete + add again)

alter table public.records drop constraint records_model_check;
alter table public.records add constraint records_model_check check (model in (
  'Member', 'KeyEnvelope', 'Invite', 'Device', 'DeviceGrant', 'Message', 'Entry', 'Event',
  'Announcement', 'Reaction', 'GameMove', 'Signal', 'Recap', 'RecapConsent'));

-- Added to the members' insert rule (a restrictive policy must pass as well):
--   * only a parent starts a recap, and it goes to the whole Nest;
--   * an answer is a Family record that names its recap. (An answer naming a recap that doesn't exist does
--     nothing: the server only counts the answers to the recap it is asked to make.)
create policy "records_insert_recaps" on public.records as restrictive for insert to authenticated
  with check (
    (records.model <> 'Recap' or (
      records.vis = 'family'
      and exists (select 1 from public.nests n
                  where n.id = records.nest_id
                    and (select auth.uid()) = any (n.parents)
                    and records.readers @> n.readers)))
    and (records.model <> 'RecapConsent' or (records.vis = 'family' and records.fields ? 'recapId'))
  );

-- One answer per member per recap.
create unique index records_one_recap_answer_idx on public.records (nest_id, owner_id, (fields ->> 'recapId'))
  where model = 'RecapConsent';
