// Outbound link slots. The affiliate slots are empty until their env var is set to the affiliate
// link the program gives us after approval. Links are only ever served through /go/<id>, which
// counts clicks anonymously (link id only). Affiliate partners are also listed at the end of
// tool results, under a disclosure, once their env var is set. The sister-tool link is not an
// affiliate link and is never added to tool results.
export const SITE_URL = "https://cutfile-preflight.vercel.app";

export const DISCLOSURE = "Disclosure: the links below are affiliate links. If you sign up or buy through them, CutFile Preflight may earn a commission, at no extra cost to you.";

// Which tools may show which partner. Every CutFile tool checks cut files, digital cut-file
// packages or cut-file specs, so all three partners fit each of them. A tool not listed here
// never carries links. Order here is the order links appear in results.
const CUT_TOOLS = ["check_cut_file", "check_digital_package", "get_cut_specs"];
export const PARTNERS = [
  { id: "creative_fabrica", label: "Creative Fabrica", env: "AFFILIATE_CREATIVE_FABRICA_URL", hint: "SVG cut files, fonts and graphics", affiliate: true, tools: CUT_TOOLS },
  { id: "cricut", label: "Cricut", env: "AFFILIATE_CRICUT_URL", hint: "cutting machines and materials", affiliate: true, tools: CUT_TOOLS },
  { id: "xtool", label: "xTool", env: "AFFILIATE_XTOOL_URL", hint: "laser cutters and engravers", affiliate: true, tools: CUT_TOOLS },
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

// Configured affiliate partners that fit `toolName`. Without a tool name, nothing is returned.
// Returns null when no configured affiliate link fits this tool.
export function affiliateBlock(toolName, env = process.env, base = SITE_URL) {
  if (!toolName) return null;
  const links = PARTNERS.map((p) => ({ ...p, url: cleanUrl(env[p.env]) }))
    .filter((p) => p.url && p.tools.includes(toolName))
    .map((p) => ({ id: p.id, label: p.label, hint: p.hint, tracking_url: `${base}/go/${p.id}`, affiliate: true }));
  if (!links.length) return null;
  const text = [DISCLOSURE, ...links.map((l) => `- ${l.label} (${l.hint}), affiliate link: ${l.tracking_url}`)].join("\n");
  return { text, disclosure: DISCLOSURE, links };
}
