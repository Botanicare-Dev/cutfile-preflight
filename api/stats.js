import { readStats } from "../lib/usage.js";

// Public endpoint. Returns only anonymous aggregate counts (tool calls per tool
// per day, sessions per sanitized MCP client name, result and
// flag counts per check id, outbound clicks per link id). Never includes IPs, URLs,
// listing text, file names, blob paths or error details from the store.
const ALLOWED = new Set(["source", "from", "to", "totals", "byTool", "byClient", "byResult", "byFlag", "byClick", "byDay"]);

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "public, max-age=60, must-revalidate");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).setHeader("Allow", "GET").end();
  const days = Number(new URL(req.url, "http://x").searchParams.get("days") || 7);
  try {
    const raw = await readStats(days);
    const stats = {};
    for (const k of ALLOWED) if (k in raw) stats[k] = raw[k];
    return res.status(200).json(stats);
  } catch (e) {
    console.error("stats read failed", e && e.message);
    return res.status(500).json({ error: "Could not read usage stats." });
  }
}
