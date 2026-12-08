// Outbound link slots. The affiliate slots are empty until their env var is set to the affiliate
// link the program gives us after approval. Links are only ever served through /go/<id>, which
// counts clicks anonymously (link id only). Affiliate partners are also listed at the end of
// tool results, under a disclosure, once their env var is set. The sister-tool link is not an
// affiliate link and is never added to tool results.
export const SITE_URL = "https://cutfile-preflight.vercel.app";

export const DISCLOSURE = "Disclosure: the links below are affiliate links. If you sign up or buy through them, CutFile Preflight may earn a commission, at no extra cost to you.";

// Order here is the order links appear in results.
export const PARTNERS = [
  { id: "creative_fabrica", label: "Creative Fabrica", env: "AFFILIATE_CREATIVE_FABRICA_URL", hint: "SVG cut files, fonts and graphics", affiliate: true },
  { id: "cricut", label: "Cricut", env: "AFFILIATE_CRICUT_URL", hint: "cutting machines and materials", affiliate: true },
  { id: "xtool", label: "xTool", env: "AFFILIATE_XTOOL_URL", hint: "laser cutters and engravers", affiliate: true },
];
const SISTER = { id: "pod_preflight", label: "POD Preflight (sister tool)", url: "https://pod-preflight.vercel.app", affiliate: false };

export function cleanUrl(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 2000) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (u.username || u.password) return "";
    return u.toString();
  } catch { return ""; }
}

// All /go/<id> targets, including the sister tool.
export function linkSlots(env = process.env) {
  const out = {};
  for (const p of PARTNERS) out[p.id] = { ...p, url: cleanUrl(env[p.env]) };
  out[SISTER.id] = { ...SISTER };
  return out;
}

// Backwards-compatible snapshot (evaluated at import time).
export const AFFILIATES = linkSlots();

export const activeAffiliates = (env = process.env) =>
  Object.entries(linkSlots(env)).filter(([, v]) => v.url).map(([id, v]) => ({ id, label: v.label }));

// Returns null when no affiliate link is configured.
export function affiliateBlock(env = process.env, base = SITE_URL) {
  const links = PARTNERS.map((p) => ({ ...p, url: cleanUrl(env[p.env]) }))
    .filter((p) => p.url)
    .map((p) => ({ id: p.id, label: p.label, hint: p.hint, tracking_url: `${base}/go/${p.id}`, affiliate: true }));
  if (!links.length) return null;
  const text = [DISCLOSURE, ...links.map((l) => `- ${l.label} (${l.hint}), affiliate link: ${l.tracking_url}`)].join("\n");
  return { text, disclosure: DISCLOSURE, links };
}
