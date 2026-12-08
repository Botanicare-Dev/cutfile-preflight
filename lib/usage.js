// Privacy-safe usage counters. We only count events such as "tool:check_cut_file:ok",
// "result:check_cut_file:fail", "flag:live_text", "click:<id>" or
// "init:claude-ai" per UTC day. No IPs, no inputs, no URLs, no user agents are stored.
// Counts are written as one small JSON blob per request to a private Vercel Blob store
// (Hobby free tier). The HTTP handler awaits flush() before finishing the response.
const buffer = new Map();
const memoryTotals = new Map(); // used when no blob store is configured (local/tests)

export const enabled = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);
export const today = (d = new Date()) => d.toISOString().slice(0, 10);

export function sanitize(s, max = 40) {
  return String(s || "unknown").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max) || "unknown";
}

export function record(event) {
  const key = `${today()}|${event}`;
  buffer.set(key, (buffer.get(key) || 0) + 1);
  memoryTotals.set(key, (memoryTotals.get(key) || 0) + 1);
}

export async function flush() {
  if (!buffer.size || !enabled()) return;
  const snapshot = {};
  for (const [k, n] of buffer) {
    const [day, event] = k.split("|");
    (snapshot[day] ||= {})[event] = n;
  }
  buffer.clear();
  const { put } = await import("@vercel/blob");
  for (const [day, events] of Object.entries(snapshot)) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await put(`usage/raw/${day.slice(0, 7)}/${day}/${id}.json`, JSON.stringify({ [day]: events }), {
      access: "private", contentType: "application/json", addRandomSuffix: false,
    });
  }
}

export function memorySnapshot() {
  const out = {};
  for (const [k, n] of memoryTotals) { const [day, event] = k.split("|"); (out[day] ||= {})[event] = n; }
  return out;
}

async function readJson(pathname) {
  const { get } = await import("@vercel/blob");
  const r = await get(pathname, { access: "private", useCache: false });
  if (!r) return null;
  return JSON.parse(await new Response(r.stream).text());
}

function merge(into, snap) {
  for (const [day, events] of Object.entries(snap)) for (const [e, n] of Object.entries(events)) {
    (into[day] ||= {})[e] = ((into[day] || {})[e] || 0) + n;
  }
}

// Reads counts for the last `days` UTC days. Finished days are rolled up into
// usage/daily/<day>.json and their raw blobs deleted, so reads stay cheap over time.
export async function readStats(days = 7) {
  days = Math.min(Math.max(1, days | 0), 62);
  const now = new Date();
  const wanted = [];
  for (let i = days - 1; i >= 0; i--) wanted.push(today(new Date(now.getTime() - i * 86400000)));
  if (!enabled()) return build(wanted, memorySnapshot(), "memory (no blob store configured)");
  const { list, put, del } = await import("@vercel/blob");
  const months = [...new Set(wanted.map((d) => d.slice(0, 7)))];
  const raw = [];
  for (const m of months) {
    let cursor;
    do { const r = await list({ prefix: `usage/raw/${m}/`, cursor, limit: 1000 }); raw.push(...r.blobs); cursor = r.hasMore ? r.cursor : undefined; } while (cursor);
  }
  const dailyList = await list({ prefix: "usage/daily/", limit: 1000 });
  const haveDaily = new Set(dailyList.blobs.map((b) => b.pathname.slice(12, 22)));
  const totals = {};
  const t = today();
  for (const day of wanted) {
    const rawForDay = raw.filter((b) => b.pathname.split("/")[3] === day);
    const daySnap = {};
    if (haveDaily.has(day)) merge(daySnap, (await readJson(`usage/daily/${day}.json`)) || {});
    for (const b of rawForDay) merge(daySnap, (await readJson(b.pathname)) || {});
    if (day < t && rawForDay.length) {
      await put(`usage/daily/${day}.json`, JSON.stringify(daySnap), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true });
      await del(rawForDay.map((b) => b.url));
    }
    merge(totals, daySnap);
  }
  return build(wanted, totals, "vercel-blob");
}

function build(wanted, snap, source) {
  const byDay = {};
  const byTool = {}, byClient = {}, byResult = {}, byFlag = {}, byClick = {};
  let toolCalls = 0, errors = 0, inits = 0;
  for (const day of wanted) {
    const ev = snap[day] || {};
    byDay[day] = ev;
    for (const [e, n] of Object.entries(ev)) {
      const [kind, a, b] = e.split(":");
      if (kind === "tool") { toolCalls += n; byTool[a] = (byTool[a] || 0) + n; if (b === "error") errors += n; }
      if (kind === "init") { inits += n; byClient[a] = (byClient[a] || 0) + n; }
      if (kind === "result") { const k = `${a}:${b}`; byResult[k] = (byResult[k] || 0) + n; }
      if (kind === "flag") byFlag[a] = (byFlag[a] || 0) + n;
      if (kind === "click") byClick[a] = (byClick[a] || 0) + n;
    }
  }
  return { source, from: wanted[0], to: wanted[wanted.length - 1], totals: { toolCalls, toolErrors: errors, sessionsStarted: inits }, byTool, byClient, byResult, byFlag, byClick, byDay };
}
