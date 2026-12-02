-- Keeps the two Resend marketing lists in step with Supabase:
--   app      -> Resend segment "App users"       (accounts that have not said no)
--   waitlist -> Resend segment "Launch waitlist" (website book-launch sign-ups)
-- The sync-marketing-contacts Edge Function (pg_cron, every 15 minutes) asks
-- marketing_sync_changes() what differs from what it last sent, applies it in
-- Resend, then records it in marketing_contact_sync. Unsubscribes made in
-- Resend (the link in every email) are never undone by the sync.

create table if not exists public.marketing_contact_sync (
  email text not null,
  list text not null check (list in ('app', 'waitlist')),
  state text not null check (state in ('subscribed', 'unsubscribed')),
  synced_at timestamptz not null default now(),
  primary key (email, list)
);
alter table public.marketing_contact_sync enable row level security;
revoke all on public.marketing_contact_sync from public, anon, authenticated;
grant select, insert, update, delete on public.marketing_contact_sync to service_role;

-- Who should be on each list right now. Internal test accounts, unconfirmed
-- emails and obvious typo domains are left out.
create or replace function public.marketing_desired_contacts()
returns table (email text, list text, state text)
language sql
stable
security definer
set search_path = public, auth
as $$
  select lower(trim(u.email)), 'app',
    case when u.raw_user_meta_data->>'marketing_opt_in' = 'false' then 'unsubscribed' else 'subscribed' end
  from auth.users u
  where u.email is not null
    and u.deleted_at is null
    and u.email_confirmed_at is not null
    and u.email !~* '(@zenfulnote\.(com|app)|@emotionarybook\.com|@emotionary\.com|@zenfulcove\.com|^keila\.shaheen|^abraham\.shaheen)'
  union all
  select lower(trim(w.email)), 'waitlist',
    case when w.status = 'active' and w.unsubscribed_at is null then 'subscribed' else 'unsubscribed' end
  from public.book_waitlist w
  where w.email !~* '(@zenfulnote\.(com|app)|@emotionarybook\.com|@emotionary\.com|@zenfulcove\.com|\.con$|@gmil\.com$)';
$$;
revoke all on function public.marketing_desired_contacts() from public, anon, authenticated;
grant execute on function public.marketing_desired_contacts() to service_role;

-- What the sync still has to do. 'removed' = was on a list, now gone (for
-- example a deleted account), so the contact leaves that segment.
create or replace function public.marketing_sync_changes(p_limit int default 200)
returns table (email text, list text, state text)
language sql
stable
security definer
set search_path = public
as $$
  select d.email, d.list, d.state
  from (select distinct on (email, list) * from public.marketing_desired_contacts() order by email, list, state) d
  left join public.marketing_contact_sync s on s.email = d.email and s.list = d.list
  where s.email is null or s.state <> d.state
  union all
  select s.email, s.list, 'removed'
  from public.marketing_contact_sync s
  where not exists (
    select 1 from public.marketing_desired_contacts() d where d.email = s.email and d.list = s.list
  )
  limit p_limit;
$$;
revoke all on function public.marketing_sync_changes(int) from public, anon, authenticated;
grant execute on function public.marketing_sync_changes(int) to service_role;

-- The lists were filled by hand on December 2, 2026 with exactly these
-- people, so the first run only has to pick up later changes.
insert into public.marketing_contact_sync (email, list, state)
select distinct on (email, list) email, list, state
from public.marketing_desired_contacts()
order by email, list, state
on conflict (email, list) do nothing;

select cron.unschedule('sync-marketing-contacts')
where exists (select 1 from cron.job where jobname = 'sync-marketing-contacts');

select cron.schedule(
  'sync-marketing-contacts',
  '7,22,37,52 * * * *',
  $$
  select net.http_post(
    url := 'https://zqrdwqvkofhxfxkondmx.supabase.co/functions/v1/sync-marketing-contacts',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-push-secret', (select secret from public.push_cron_secret limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
