// Affiliate config slot. Empty on purpose: no programs have been joined yet.
// To enable one later, set its url (or the matching env var) and redeploy. Links are only served
// through /go/<id>, which counts clicks anonymously. Nothing here is shown in tool output until
// a url is set.
export const AFFILIATES = {
  creative_fabrica: { label: "Creative Fabrica", url: process.env.AFFILIATE_CREATIVE_FABRICA_URL || "" },
  cricut: { label: "Cricut", url: process.env.AFFILIATE_CRICUT_URL || "" },
  pod_preflight: { label: "POD Preflight (sister tool)", url: "https://pod-preflight.vercel.app" },
};
export const activeAffiliates = () => Object.entries(AFFILIATES).filter(([, v]) => v.url).map(([id, v]) => ({ id, label: v.label }));
