import { linkSlots } from "../lib/affiliates.js";
import { record, flush, sanitize } from "../lib/usage.js";

// /go/<id> -> configured outbound link. Counts the click (id only). 404 until a url is set.
// HEAD requests are not counted.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).setHeader("Allow", "GET, HEAD").end();
  const id = sanitize(new URL(req.url, "http://x").searchParams.get("id") || "");
  const slots = linkSlots();
  const target = Object.hasOwn(slots, id) ? slots[id] : null;
  if (!target || !target.url) return res.status(404).send("Link not configured.");
  if (req.method === "GET") {
    record(`click:${id}`);
    try { await flush(); } catch (e) { console.error("usage flush failed", e && e.message); }
  }
  res.setHeader("Referrer-Policy", "no-referrer-when-downgrade");
  return res.redirect(302, target.url);
}
