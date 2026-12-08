// Minimal, stateless MCP server (JSON-RPC 2.0 over Streamable HTTP, JSON responses).
import { analyzeSvg, SvgError } from "./svg.js";
import { checkPackage } from "./package.js";
import { ZipError } from "./zip.js";
import { getSpecs, TARGET_IDS } from "./specs.js";
import { fetchPublicFile, FetchError, LIMITS, looksLikeHtml } from "./fetch.js";
import { record, sanitize } from "./usage.js";
import { affiliateBlock } from "./affiliates.js";

export const SERVER_INFO = { name: "cutfile-preflight", title: "CutFile Preflight", version: "1.0.1", websiteUrl: "https://cutfile-preflight.vercel.app" };
export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const INPUT_LIMITS = { base64Bytes: 3 * 1024 * 1024, svgTextChars: 3 * 1024 * 1024, files: 50 };
const INSTRUCTIONS = "CutFile Preflight checks SVG cut files and digital-download packages before you sell or upload them. Use check_cut_file with a public SVG URL (or the SVG text/base64) to test it against Cricut Design Space's published upload rules (5,000-path limit, no live text, clipping paths, gradient/pattern fills, embedded or linked images) plus open paths, outline-only shapes and specks. Use check_digital_package with a ZIP URL to list its contents without extracting and check Etsy's digital-file rules (up to 5 files, 20MB each, supported types, 70-character names). get_cut_specs returns every rule with its source and the date it was checked. Results are measured checks, not a guarantee of upload or approval.";

const ro = (title, openWorld = false) => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld });

export const TOOLS = [
  {
    name: "check_cut_file",
    title: "Check an SVG cut file",
    description: "Check an SVG before uploading it to Cricut Design Space (or selling it as a cut file). Counts shapes against Design Space's 5,000-path limit and finds what Cricut lists as unsupported: live text, clipping paths/masks, gradient or pattern fills, embedded raster images and linked images. Also flags open paths, outline-only (stroke) shapes, tiny specks, hidden shapes and a missing viewBox, and notes that Silhouette Studio's free edition can't open SVG. Give a public URL (Google Drive/Dropbox share links work if public), the SVG markup, or base64. Returns pass/warn/fail with fixes and sources.",
    inputSchema: {
      type: "object",
      properties: {
        svg_url: { type: "string", description: "Public http(s) URL of the .svg file (max 15 MB)." },
        svg_text: { type: "string", description: "Alternative: the SVG markup itself (max about 3 MB)." },
        svg_base64: { type: "string", description: "Alternative: the file as base64 (max about 3 MB decoded)." },
        file_name: { type: "string", description: "Optional file name, used only in the reply." },
      },
      additionalProperties: false,
    },
    annotations: ro("Check an SVG cut file", true),
  },
  {
    name: "check_digital_package",
    title: "Check an Etsy digital download package",
    description: "Check the files for an Etsy digital (instant download) listing. For a ZIP (URL or base64) it reads the ZIP's table of contents and lists every file without extracting it, then checks the ZIP and any other listing files against Etsy's rules: up to 5 files, 20MB each, supported file types (SVG must be zipped), names up to 70 characters of letters, numbers, periods, underscores or hyphens. Also flags password-protected entries, unusual compression, __MACOSX/.DS_Store clutter, nested archives and missing DXF for Silhouette users. Set check_svgs to also run the cut-file checks on SVGs inside (decompressed in memory, up to 10). You can also pass just names and sizes in files to check a planned listing.",
    inputSchema: {
      type: "object",
      properties: {
        zip_url: { type: "string", description: "Public http(s) URL of the .zip (max 60 MB)." },
        zip_base64: { type: "string", description: "Alternative: the ZIP as base64 (max about 3 MB decoded)." },
        zip_file_name: { type: "string", description: "The name the ZIP will have on Etsy (buyers see it). Defaults to the URL's file name." },
        files: { type: "array", maxItems: INPUT_LIMITS.files, description: "Other files for the same listing (or a planned file set), by name and size.", items: { type: "object", properties: { name: { type: "string" }, size_bytes: { type: "integer", minimum: 0 } }, required: ["name"], additionalProperties: false } },
        check_svgs: { type: "boolean", description: "Also check up to 10 SVGs inside the ZIP against Cricut rules (default false)." },
      },
      additionalProperties: false,
    },
    annotations: ro("Check an Etsy digital download package", true),
  },
  {
    name: "get_cut_specs",
    title: "Get cut-file and digital-download rules",
    description: "The rules this server checks, each with its source URL and the date it was last checked: Cricut Design Space SVG upload rules, Silhouette Studio file support by edition, and Etsy digital-listing file rules. Call with no target to list targets.",
    inputSchema: { type: "object", properties: { target: { type: "string", enum: TARGET_IDS } }, additionalProperties: false },
    annotations: ro("Get cut-file and digital-download rules"),
  },
];

export class RpcError extends Error { constructor(code, message) { super(message); this.code = code; } }
export class UserError extends Error {}

function decodeBase64(s) {
  const clean = String(s).replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new UserError("The base64 data is not valid base64.");
  if (clean.length * 0.75 > INPUT_LIMITS.base64Bytes * 1.01) throw new UserError(`The base64 file is over ${INPUT_LIMITS.base64Bytes / 1048576} MB. Use a public URL instead.`);
  const buf = Buffer.from(clean, "base64");
  if (!buf.length) throw new UserError("The base64 data is empty.");
  return buf;
}

function nameFromUrl(u) { try { return decodeURIComponent(new URL(u).pathname.split("/").pop() || "") || null; } catch { return null; } }

function summarizeSvg(r) {
  const c = r.counts;
  const n = c.cricutPathEstimate;
  const size = r.file.bytes < 1024 ? `${r.file.bytes} bytes` : r.file.bytes < 1048576 ? `${(r.file.bytes / 1024).toFixed(0)} KB` : `${(r.file.bytes / 1048576).toFixed(1)} MB`;
  const lines = [`${r.status.toUpperCase()} for Cricut Design Space: ${n === 1 ? "1 shape" : `about ${n.toLocaleString("en-US")} shapes`} (limit 5,000), ${size}${r.file.physicalSize ? `, ${r.file.physicalSize.widthIn} x ${r.file.physicalSize.heightIn} in` : ""}.`];
  for (const k of r.checks) if (k.level !== "info") lines.push(`  - ${k.level}: ${k.message}${k.fix ? ` Fix: ${k.fix}` : ""}`);
  lines.push(`Silhouette: ${r.targets.silhouette_studio.note}`);
  return lines.join("\n");
}

const fmt = (b) => (b < 1e6 ? `${(b / 1e3).toFixed(1)} KB` : `${(b / 1e6).toFixed(2)} MB`);

function summarizePackage(r) {
  const lines = [`${r.status.toUpperCase()} for an Etsy digital listing: ${r.listingFiles.length} listing file(s).`];
  if (r.zip) lines.push(`ZIP: ${r.zip.fileCount} file(s), ${fmt(r.zip.archiveBytes)}, unzips to ${fmt(r.zip.totalUncompressedBytes)}. Types: ${Object.entries(r.zip.byExtension).map(([e, n]) => `${n} ${e}`).join(", ") || "none"}.`);
  for (const k of r.checks) if (k.level !== "info") lines.push(`  - ${k.level}${k.file ? ` [${k.file}]` : ""}: ${k.message}${k.fix ? ` Fix: ${k.fix}` : ""}`);
  if (r.zip?.svgReports) for (const s of r.zip.svgReports) lines.push(`  SVG ${s.name}: ${s.status}${s.problems?.length ? ` (${s.problems.map((p) => p.id).join(", ")})` : ""}${s.error ? ` (${s.error})` : ""}`);
  return lines.join("\n");
}

function recordFlags(tool, data) {
  record(`result:${tool}:${data.status}`);
  const ids = new Set((data.checks || []).filter((c) => c.level === "fail" || c.level === "warn").map((c) => c.id));
  for (const id of ids) record(`flag:${sanitize(id)}`);
}

export async function callTool(name, args = {}, deps = {}) {
  const fetcher = deps.fetchPublicFile || fetchPublicFile;
  switch (name) {
    case "check_cut_file": {
      let buf; let fileName = args.file_name || null;
      const given = ["svg_url", "svg_text", "svg_base64"].filter((k) => args[k]);
      if (given.length > 1) throw new UserError("Give only one of svg_url, svg_text or svg_base64.");
      if (args.svg_url) {
        const r = await fetcher(args.svg_url, { maxBytes: LIMITS.svgBytes, accept: "image/svg+xml,text/xml,*/*" });
        buf = r.buf; fileName ||= nameFromUrl(args.svg_url);
        if (looksLikeHtml(buf)) throw new UserError("The link returned a web page, not an SVG file. Use a direct or public download link (for Google Drive, share as 'Anyone with the link').");
      } else if (args.svg_text) {
        if (String(args.svg_text).length > INPUT_LIMITS.svgTextChars) throw new UserError(`svg_text is over ${INPUT_LIMITS.svgTextChars / 1048576} MB. Use a public URL instead.`);
        buf = Buffer.from(String(args.svg_text), "utf8");
      } else if (args.svg_base64) buf = decodeBase64(args.svg_base64);
      else throw new UserError("Provide svg_url, svg_text or svg_base64.");
      if (!buf.length) throw new UserError("The file is empty.");
      const data = analyzeSvg(buf, { fileName });
      recordFlags(name, data);
      return { text: summarizeSvg(data), data };
    }
    case "check_digital_package": {
      if (args.zip_url && args.zip_base64) throw new UserError("Give only one of zip_url or zip_base64.");
      let zipBuffer = null; let zipName = args.zip_file_name || null;
      if (args.zip_url) {
        const r = await fetcher(args.zip_url, { maxBytes: LIMITS.zipBytes, accept: "application/zip,application/octet-stream,*/*" });
        zipBuffer = r.buf; zipName ||= nameFromUrl(args.zip_url);
        if (looksLikeHtml(zipBuffer)) throw new UserError("The link returned a web page, not a ZIP file. Use a direct or public download link.");
      } else if (args.zip_base64) zipBuffer = decodeBase64(args.zip_base64);
      const files = Array.isArray(args.files) ? args.files.slice(0, INPUT_LIMITS.files) : [];
      for (const f of files) if (!f || typeof f.name !== "string") throw new UserError("Each item in files needs a name.");
      if (!zipBuffer && !files.length) throw new UserError("Provide zip_url, zip_base64 or files.");
      const data = checkPackage({ zipBuffer, zipName, files, checkSvgs: Boolean(args.check_svgs) });
      recordFlags(name, data);
      return { text: summarizePackage(data), data };
    }
    case "get_cut_specs": {
      const data = getSpecs(args.target);
      return { text: JSON.stringify(data, null, 2), data };
    }
    default:
      throw new RpcError(-32602, `Unknown tool: ${name}`);
  }
}

const isUserFacing = (e) => e instanceof UserError || e instanceof FetchError || e instanceof SvgError || e instanceof ZipError || /^Unknown target|^Provide /.test(e.message || "");

export async function handleMessage(msg, deps = {}) {
  const isRequest = msg && typeof msg === "object" && "id" in msg && msg.id !== null;
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    if (msg && msg.jsonrpc === "2.0" && ("result" in msg || "error" in msg)) return null;
    return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
  }
  if (!isRequest) return null;
  const reply = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  try {
    switch (msg.method) {
      case "initialize": {
        const requested = msg.params?.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
        record(`init:${sanitize(msg.params?.clientInfo?.name)}`);
        return reply({ protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case "ping": return reply({});
      case "tools/list": record("list:tools"); return reply({ tools: TOOLS });
      case "resources/list": return reply({ resources: [] });
      case "prompts/list": return reply({ prompts: [] });
      case "tools/call": {
        const name = msg.params?.name;
        if (!TOOLS.some((t) => t.name === name)) throw new RpcError(-32602, `Unknown tool: ${name}`);
        const args = msg.params?.arguments;
        if (args != null && (typeof args !== "object" || Array.isArray(args))) throw new RpcError(-32602, "arguments must be an object");
        try {
          const out = await callTool(name, args || {}, deps);
          record(`tool:${name}:ok`);
          let { text, data } = out;
          // Affiliate links (only partners whose AFFILIATE_* env var is set), with a disclosure
          // placed before the first link. Nothing is added while all affiliate slots are empty.
          const aff = affiliateBlock(name, deps.env || process.env);
          if (aff) {
            text = `${text}\n\n${aff.text}`;
            data = Array.isArray(data) || !data || typeof data !== "object"
              ? { result: data, affiliate_disclosure: aff.disclosure, affiliate_links: aff.links }
              : { ...data, affiliate_disclosure: aff.disclosure, affiliate_links: aff.links };
          }
          return reply({ content: [{ type: "text", text }], structuredContent: data, isError: false });
        } catch (e) {
          if (e instanceof RpcError) throw e;
          record(`tool:${name}:error`);
          if (!isUserFacing(e)) console.error("tool failure", name, e && e.stack);
          return reply({ content: [{ type: "text", text: `Error: ${isUserFacing(e) ? e.message : "The check failed unexpectedly. Try again, or re-export the file."}` }], isError: true });
        }
      }
      default: throw new RpcError(-32601, `Method not found: ${msg.method}`);
    }
  } catch (e) {
    return { jsonrpc: "2.0", id: msg.id, error: { code: e.code || -32603, message: e.message } };
  }
}

export async function handleBody(body, deps) {
  if (Array.isArray(body)) {
    if (body.length > 20) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch too large" } };
    const out = (await Promise.all(body.map((m) => handleMessage(m, deps)))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleMessage(body, deps);
}
