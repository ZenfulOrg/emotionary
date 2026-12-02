// sync-marketing-contacts — runs every 15 minutes (pg_cron). Keeps the two
// Resend marketing lists in step with Supabase:
//   app      -> segment "App users"       (accounts that have not said no)
//   waitlist -> segment "Launch waitlist" (website book-launch sign-ups)
// marketing_sync_changes() lists what differs from the last sync; each change
// is applied in Resend and then recorded in marketing_contact_sync, so a
// failed call is simply retried next run. Never re-subscribes anyone: an
// unsubscribe made in Resend (the link in every email) always stands.
// Needs RESEND_API_KEY (Full access, so it can manage contacts).

import { createClient } from 'npm:@supabase/supabase-js@2';

type Change = { email: string; list: 'app' | 'waitlist'; state: 'subscribed' | 'unsubscribed' | 'removed' };

const SEGMENT_NAMES: Record<Change['list'], string> = { app: 'App users', waitlist: 'Launch waitlist' };
const RESEND = 'https://api.resend.com';
// Resend allows 10 requests a second per team; stay well under it.
const PAUSE_MS = 250;

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function resend(method: string, path: string, body?: unknown): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${RESEND}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    await sleep(PAUSE_MS);
    if (response.status !== 429 || attempt >= 2) return response;
    const wait = Number(response.headers.get('retry-after') ?? '1');
    await sleep(Math.min(Math.max(wait, 1), 10) * 1000);
  }
}

async function segmentIds(): Promise<Record<Change['list'], string>> {
  const response = await resend('GET', '/segments');
  if (!response.ok) throw new Error(`Resend segments ${response.status}: ${await response.text()}`);
  const { data } = (await response.json()) as { data: { id: string; name: string }[] };
  const ids = {} as Record<Change['list'], string>;
  for (const list of Object.keys(SEGMENT_NAMES) as Change['list'][]) {
    const match = data.find((segment) => segment.name === SEGMENT_NAMES[list]);
    if (!match) throw new Error(`Resend segment "${SEGMENT_NAMES[list]}" not found.`);
    ids[list] = match.id;
  }
  return ids;
}

const path = (email: string) => `/contacts/${encodeURIComponent(email)}`;

/** Applies one change in Resend. True when Resend now matches (or there was nothing to do). */
async function apply(change: Change, segments: Record<Change['list'], string>): Promise<boolean> {
  const segment = segments[change.list];
  if (change.state === 'subscribed') {
    const existing = await resend('GET', path(change.email));
    if (existing.status === 404) {
      const created = await resend('POST', '/contacts', { email: change.email, segments: [{ id: segment }] });
      return created.ok;
    }
    if (!existing.ok) return false;
    // Existing contact: join the list, leave their unsubscribe choice alone.
    const added = await resend('POST', `${path(change.email)}/segments/${segment}`);
    return added.ok;
  }
  if (change.state === 'unsubscribed') {
    const updated = await resend('PATCH', path(change.email), { unsubscribed: true });
    return updated.ok || updated.status === 404;
  }
  const removed = await resend('DELETE', `${path(change.email)}/segments/${segment}`);
  return removed.ok || removed.status === 404;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  // Same secret as send-notifications: only pg_cron and the admin panel have it.
  const { data: secretRow } = await supabase.from('push_cron_secret').select('secret').single();
  const provided = req.headers.get('x-push-secret') ?? '';
  if (!secretRow?.secret || provided !== secretRow.secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  const { dryRun = false } = (await req.json().catch(() => ({}))) as { dryRun?: boolean };
  const { data, error } = await supabase.rpc('marketing_sync_changes', { p_limit: 200 });
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  const changes = (data ?? []) as Change[];

  if (dryRun) {
    const counts: Record<string, number> = {};
    for (const change of changes) counts[`${change.list}:${change.state}`] = (counts[`${change.list}:${change.state}`] ?? 0) + 1;
    return Response.json({ ok: true, dryRun: true, pending: changes.length, counts });
  }
  if (changes.length === 0) return Response.json({ ok: true, applied: 0 });
  if (!Deno.env.get('RESEND_API_KEY')) {
    return Response.json({ ok: false, error: 'RESEND_API_KEY is not set.' }, { status: 500 });
  }

  let segments: Record<Change['list'], string>;
  try {
    segments = await segmentIds();
  } catch (err) {
    console.error(err);
    return Response.json({ ok: false, error: String(err) }, { status: 500 });
  }

  let applied = 0;
  const failed: string[] = [];
  for (const change of changes) {
    try {
      if (!(await apply(change, segments))) {
        failed.push(`${change.list}:${change.state}`);
        continue;
      }
      const record =
        change.state === 'removed'
          ? supabase.from('marketing_contact_sync').delete().match({ email: change.email, list: change.list })
          : supabase.from('marketing_contact_sync').upsert({
              email: change.email,
              list: change.list,
              state: change.state,
              synced_at: new Date().toISOString(),
            });
      const { error: recordError } = await record;
      if (recordError) failed.push(`record:${recordError.message}`);
      else applied++;
    } catch (err) {
      console.error(err);
      failed.push(`${change.list}:${change.state}`);
    }
  }
  // Counts only: no email addresses in logs.
  return Response.json({ ok: failed.length === 0, applied, failed: failed.length, failures: [...new Set(failed)] });
});
