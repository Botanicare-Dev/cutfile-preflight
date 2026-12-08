import { AFFILIATES } from "../lib/affiliates.js";
import { record, flush, sanitize } from "../lib/usage.js";

// /go/<id> -> configured outbound link. Counts the click (id only). 404 until a url is set.
export default async function handler(req, res) {
  const id = sanitize(new URL(req.url, "http://x").searchParams.get("id") || "");
  const target = AFFILIATES[id];
  if (!target || !target.url) return res.status(404).setHeader("Cache-Control", "no-store").send("Link not configured.");
  record(`click:${id}`);
  try { await flush(); } catch (e) { console.error("usage flush failed", e && e.message); }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer-when-downgrade");
  return res.redirect(302, target.url);
}
