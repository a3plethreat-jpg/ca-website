/**
 * ca-visitor-monitor — privacy-friendly visitor counting + uptime watching for coachatriplethreat.com.
 *
 *  POST /hit   the site's beacon reports one page view (no cookies; IP is never stored,
 *              only a hash that rotates every day, so people can't be followed across days).
 *  cron (hourly)  health-checks the site; sends an alert to Meka after 2 failed checks in a row;
 *              and sends yesterday's daily report to Meka once per day (retries hourly until it succeeds).
 *
 * Meka is told to pass the report on to Coach A on Telegram and never to contact visitors.
 */
interface D1Result<T> { results: T[] }
interface D1Stmt { bind(...v: unknown[]): D1Stmt; run(): Promise<unknown>; all<T = Record<string, unknown>>(): Promise<D1Result<T>>; first<T = Record<string, unknown>>(): Promise<T | null> }
interface D1 { prepare(q: string): D1Stmt; batch(s: D1Stmt[]): Promise<unknown> }
export interface Env {
  DB: D1;
  SITE_URL: string;
  ALLOWED_ORIGINS: string;
  BASE44_AGENT_ID: string;
  BASE44_CONVERSATION_ID: string;
  BASE44_TOKEN?: string;
}

const MANILA_OFFSET_MS = 8 * 3600 * 1000; // Philippines: UTC+8, no daylight saving

export const manilaDay = (ms: number) => new Date(ms + MANILA_OFFSET_MS).toISOString().slice(0, 10);
export const previousDay = (day: string) => manilaDay(Date.parse(day + "T00:00:00Z") - 86400000 + MANILA_OFFSET_MS);

const BOT = /bot|crawl|spider|slurp|headless|preview|facebookexternalhit|monitor|curl|wget|python|lighthouse/i;

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim());
  const ok = origin && allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin! : "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : "");

function refHost(ref: string, selfHosts: string[]): string {
  try {
    const h = new URL(ref).hostname.replace(/^www\./, "");
    return selfHosts.includes(h) ? "" : h;
  } catch {
    return "";
  }
}

async function handleHit(req: Request, env: Env): Promise<Response> {
  const origin = req.headers.get("Origin");
  const cors = corsHeaders(env, origin);
  if (cors["Access-Control-Allow-Origin"] === "null") return new Response(null, { status: 403, headers: cors });
  const ua = req.headers.get("User-Agent") ?? "";
  if (!ua || BOT.test(ua)) return new Response(null, { status: 204, headers: cors });

  let body: { p?: unknown; r?: unknown } = {};
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new Response(null, { status: 400, headers: cors });
  }
  const day = manilaDay(Date.now());
  const ip = req.headers.get("CF-Connecting-IP") ?? "";
  const vid = await sha256(`${ip}|${ua}|${day}|ca-visitors`);
  const path = clean(body.p, 120).split("?")[0].split("#")[0] || "/";
  const selfHosts = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim().replace(/^https?:\/\//, "").replace(/^www\./, ""));
  const ref = refHost(clean(body.r, 300), selfHosts);
  const country = (req.headers.get("CF-IPCountry") ?? "??").slice(0, 2);
  const device = /mobile|android|iphone|ipad/i.test(ua) ? "mobile" : "desktop";
  await env.DB.prepare("INSERT INTO hits (day, vid, path, ref, country, device) VALUES (?,?,?,?,?,?)")
    .bind(day, vid, path, ref, country, device)
    .run();
  return new Response(null, { status: 204, headers: cors });
}

// ---- Meka ----
async function sendToMeka(env: Env, header: string, text: string): Promise<boolean> {
  const token = env.BASE44_TOKEN?.trim();
  if (!token) {
    console.warn("[monitor] BASE44_TOKEN not set; report not sent");
    return false;
  }
  try {
    const res = await fetch(
      `https://app.base44.com/api/agents/${encodeURIComponent(env.BASE44_AGENT_ID)}/conversations/${encodeURIComponent(env.BASE44_CONVERSATION_ID)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "user", content: `${header}\n\n${text}` }),
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) console.warn(`[monitor] Meka HTTP ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn("[monitor] Meka error", err);
    return false;
  }
}

async function getState(env: Env, k: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT v FROM state WHERE k=?").bind(k).first<{ v: string }>();
  return row?.v ?? null;
}
const setState = (env: Env, k: string, v: string) =>
  env.DB.prepare("INSERT INTO state (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run();

// ---- health check ----
async function healthCheck(env: Env): Promise<void> {
  const t0 = Date.now();
  let status = 0;
  let ok = 0;
  try {
    const res = await fetch(env.SITE_URL, { redirect: "follow", signal: AbortSignal.timeout(10000), headers: { "User-Agent": "ca-visitor-monitor/1.0" } });
    status = res.status;
    ok = res.ok ? 1 : 0;
  } catch {
    status = 0;
  }
  const ms = Date.now() - t0;
  await env.DB.prepare("INSERT INTO checks (ts, day, ok, status, ms) VALUES (?,?,?,?,?)")
    .bind(Math.floor(t0 / 1000), manilaDay(t0), ok, status, ms)
    .run();

  if (ok) {
    await setState(env, "alerted", "0");
    return;
  }
  const last = await env.DB.prepare("SELECT ok FROM checks ORDER BY ts DESC LIMIT 2").all<{ ok: number }>();
  const twoFails = last.results.length === 2 && last.results.every((r) => r.ok === 0);
  if (twoFails && (await getState(env, "alerted")) !== "1") {
    const sent = await sendToMeka(
      env,
      "[SITE DOWN ALERT] coachatriplethreat.com failed 2 health checks in a row.",
      `Last status: ${status || "no response"} (${ms} ms) at ${new Date(t0 + MANILA_OFFSET_MS).toISOString().replace("T", " ").slice(0, 16)} Manila time.\nPlease tell Coach A on Telegram right away. Do not contact visitors.`,
    );
    if (sent) await setState(env, "alerted", "1");
  }
}

// ---- daily report ----
interface Count { n: number }
const top = (rows: { k: string; n: number }[], empty: string) =>
  rows.length ? rows.map((r) => `${r.k} (${r.n})`).join(", ") : empty;

export async function buildReport(env: Env, day: string): Promise<string> {
  const q = <T>(sql: string, ...b: unknown[]) => env.DB.prepare(sql).bind(...b).all<T>();
  const [views, uniq, pages, refs, countries, devices, checks, prior] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE day=?").bind(day).first<Count>(),
    env.DB.prepare("SELECT COUNT(DISTINCT vid) AS n FROM hits WHERE day=?").bind(day).first<Count>(),
    q<{ k: string; n: number }>("SELECT path AS k, COUNT(*) AS n FROM hits WHERE day=? GROUP BY path ORDER BY n DESC LIMIT 5", day),
    q<{ k: string; n: number }>("SELECT ref AS k, COUNT(*) AS n FROM hits WHERE day=? AND ref<>'' GROUP BY ref ORDER BY n DESC LIMIT 5", day),
    q<{ k: string; n: number }>("SELECT country AS k, COUNT(DISTINCT vid) AS n FROM hits WHERE day=? GROUP BY country ORDER BY n DESC LIMIT 5", day),
    q<{ k: string; n: number }>("SELECT device AS k, COUNT(DISTINCT vid) AS n FROM hits WHERE day=? GROUP BY device ORDER BY n DESC", day),
    env.DB.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(ok),0) AS up, COALESCE(AVG(ms),0) AS ms FROM checks WHERE day=?").bind(day).first<{ total: number; up: number; ms: number }>(),
    env.DB.prepare("SELECT COUNT(DISTINCT vid) AS n FROM hits WHERE day=?").bind(previousDay(day)).first<Count>(),
  ]);
  const u = uniq?.n ?? 0;
  const p = prior?.n ?? 0;
  const trend = p === 0 ? "" : ` (${u >= p ? "+" : ""}${u - p} vs the day before)`;
  const total = checks?.total ?? 0;
  const uptime = total ? `${Math.round(((checks!.up) / total) * 1000) / 10}% (${checks!.up}/${total} hourly checks OK, avg ${Math.round(checks!.ms)} ms)` : "no checks recorded";
  return [
    `Date: ${day} (Manila time)`,
    `Unique visitors: ${u}${trend}`,
    `Page views: ${views?.n ?? 0}`,
    `Top pages: ${top(pages.results, "none")}`,
    `Where they came from: ${top(refs.results, "mostly direct / no referrer")}`,
    `Countries (visitors): ${top(countries.results, "none")}`,
    `Devices (visitors): ${top(devices.results, "none")}`,
    `Site uptime: ${uptime}`,
  ].join("\n");
}

async function maybeSendDailyReport(env: Env): Promise<void> {
  const yesterday = previousDay(manilaDay(Date.now()));
  if ((await getState(env, "last_report_day")) === yesterday) return;
  const text = await buildReport(env, yesterday);
  const sent = await sendToMeka(
    env,
    "[DAILY SITE REPORT] Visitor summary for coachatriplethreat.com. Please send a short version of this to Coach A on Telegram, and mention anything unusual (a big jump or drop, or the site being down). Do not contact visitors.",
    text,
  );
  if (sent) {
    await setState(env, "last_report_day", yesterday);
    // keep 35 days of raw data
    const cutoff = manilaDay(Date.now() - 35 * 86400000);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM hits WHERE day < ?").bind(cutoff),
      env.DB.prepare("DELETE FROM checks WHERE day < ?").bind(cutoff),
    ]);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/hit") {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(env, req.headers.get("Origin")) });
      if (req.method === "POST") return handleHit(req, env);
      return new Response(null, { status: 405 });
    }
    return Response.json({ ok: true, service: "ca-visitor-monitor" });
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await healthCheck(env);
    await maybeSendDailyReport(env);
  },
};
