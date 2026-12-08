// Fetch a public file URL safely: http(s) only, no private/internal network targets (checked on
// every redirect hop), a byte cap enforced while streaming, and an overall timeout.
import { lookup } from "node:dns/promises";
import net from "node:net";

export const LIMITS = { svgBytes: 15 * 1024 * 1024, zipBytes: 60 * 1024 * 1024, timeoutMs: 20000, redirects: 5 };

export class FetchError extends Error {}

export function normalizeShareLink(u) {
  const url = new URL(u);
  const host = url.hostname.toLowerCase();
  const m = url.pathname.match(/^\/file\/d\/([\w-]+)/);
  if (host === "drive.google.com" && m) return `https://drive.google.com/uc?export=download&id=${m[1]}`;
  if (host === "drive.google.com" && url.searchParams.get("id")) return `https://drive.google.com/uc?export=download&id=${url.searchParams.get("id")}`;
  if (host.endsWith("dropbox.com")) { url.searchParams.set("dl", "1"); return url.toString(); }
  return url.toString();
}

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}

async function assertPublic(urlStr, lookupImpl = lookup) {
  let url;
  try { url = new URL(urlStr); } catch { throw new FetchError("That is not a valid URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new FetchError("Only http and https URLs are supported.");
  if (url.username || url.password) throw new FetchError("URLs with credentials are not allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addrs;
  try { addrs = net.isIP(host) ? [{ address: host }] : await lookupImpl(host, { all: true }); } catch { throw new FetchError(`Could not resolve ${host}.`); }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new FetchError("That address is not a public internet host.");
  return url;
}

export async function fetchPublicFile(rawUrl, { maxBytes, timeoutMs = LIMITS.timeoutMs, accept = "*/*", fetchImpl = fetch, lookupImpl = lookup } = {}) {
  let current;
  try { current = normalizeShareLink(rawUrl); } catch { throw new FetchError("That is not a valid URL."); }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const mb = (n) => (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0);
  try {
    for (let hop = 0; hop <= LIMITS.redirects; hop++) {
      await assertPublic(current, lookupImpl);
      const res = await fetchImpl(current, { redirect: "manual", signal: ctrl.signal, headers: { "user-agent": "cutfile-preflight/1.0 (+https://cutfile-preflight.vercel.app)", accept } });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { current = new URL(res.headers.get("location"), current).toString(); continue; }
      if (!res.ok) throw new FetchError(`The URL returned HTTP ${res.status}. Make sure the link is public.`);
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared > maxBytes) throw new FetchError(`File is ${mb(declared)} MB; this checker reads files up to ${mb(maxBytes)} MB.`);
      const chunks = []; let total = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) { ctrl.abort(); throw new FetchError(`File is over ${mb(maxBytes)} MB; this checker reads files up to that size.`); }
        chunks.push(Buffer.from(value));
      }
      const buf = Buffer.concat(chunks);
      const ctype = res.headers.get("content-type") || "";
      return { buf, contentType: ctype, finalUrl: current };
    }
    throw new FetchError("Too many redirects.");
  } catch (e) {
    if (e.name === "AbortError") throw new FetchError(`Timed out after ${timeoutMs / 1000} s downloading the file.`);
    throw e;
  } finally { clearTimeout(timer); }
}

export function looksLikeHtml(buf) {
  const head = buf.subarray(0, 512).toString("utf8").toLowerCase();
  return /<!doctype html|<html[\s>]/.test(head);
}
