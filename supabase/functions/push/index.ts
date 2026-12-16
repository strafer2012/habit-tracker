// Отправка пуш-напоминаний (Supabase Edge Function `push`, без проверки JWT).
// Будит её таймер pg_cron (public.push_tick), когда кому-то пора напомнить,
// а также приложение после «тестового уведомления» и CI после выкладки.
//   POST {}                         — забрать готовые сообщения (push_claim) и отправить
//   POST {action, token}            — кнопка в уведомлении: 'done' | 'snooze'
// Безопасно вызывать кому угодно: отправляется только то, что по расписанию уже пора,
// а кнопки работают лишь с одноразовым токеном из уведомления.
// Ключи VAPID создаются при первом запуске и хранятся в базе (private.push_config).
import postgres from 'npm:postgres@3.4.5';
import webpush from 'npm:web-push@3.6.7';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2, idle_timeout: 20 });
const SELF = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '') + '/functions/v1/push';
const SUBJECT = 'https://strafer2012.github.io/habit-tracker/';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

interface Cfg { functions_url: string | null; vapid_public: string | null; vapid_private: string | null }

async function config(): Promise<Cfg> {
  const [c] = await sql<Cfg[]>`select functions_url, vapid_public, vapid_private from private.push_config`;
  if (!c?.vapid_private || c.functions_url !== SELF) {
    const k = c?.vapid_private ? { publicKey: null, privateKey: null } : webpush.generateVAPIDKeys();
    await sql`select public.push_set_config(${SELF}, ${k.publicKey}, ${k.privateKey})`;
    const [n] = await sql<Cfg[]>`select functions_url, vapid_public, vapid_private from private.push_config`;
    return n;
  }
  return c;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const body = await req.json().catch(() => ({}));
  try {
    if (body?.action && body?.token) {
      if (!/^[0-9a-f-]{36}$/i.test(String(body.token))) return json({ error: 'bad token' }, 400);
      const [r] = await sql`select public.push_action(${body.token}::uuid, ${String(body.action)}) as result`;
      return json({ result: r.result });
    }

    const cfg = await config();
    webpush.setVapidDetails(SUBJECT, cfg.vapid_public!, cfg.vapid_private!);
    const rows = await sql<{ endpoint: string; p256dh: string; auth: string; payload: Record<string, unknown> }[]>`
      select endpoint, p256dh, auth, payload from public.push_claim()`;
    let sent = 0, gone = 0, failed = 0;
    await Promise.all(rows.map(async (r) => {
      try {
        await webpush.sendNotification(
          { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
          JSON.stringify({ ...r.payload, fn: SELF }),
          { TTL: 3600, urgency: 'high' },
        );
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { // устройство отписалось или удалило приложение
          gone++;
          await sql`select public.push_remove_endpoint(${r.endpoint})`;
        } else {
          failed++;
          console.error('push failed', code, String((e as Error).message).slice(0, 200));
        }
      }
    }));
    return json({ sent, gone, failed });
  } catch (e) {
    console.error(e);
    return json({ error: 'internal' }, 500);
  }
});
