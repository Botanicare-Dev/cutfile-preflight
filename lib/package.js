// Etsy digital-download package checks: the listing-level files (max 5, 20MB each, allowed types,
// name rules) and, for a ZIP, its table of contents (listed, never extracted).
import { TARGETS, ruleRef } from "./specs.js";
import { readZipDirectory, inflateEntry } from "./zip.js";
import { analyzeSvg } from "./svg.js";

const E = TARGETS.etsy_digital;
const NAME_OK = /^[A-Za-z0-9._-]+$/;
const JUNK = [/(^|\/)__MACOSX\//, /(^|\/)\.DS_Store$/, /(^|\/)Thumbs\.db$/i, /(^|\/)desktop\.ini$/i, /(^|\/)\._[^/]+$/];
const CUT_EXT = new Set(["svg", "dxf", "eps", "pdf", "png", "studio3", "ai", "jpg", "jpeg", "pes", "dst", "jef", "exp", "stl"]);
const ext = (n) => { const m = /\.([A-Za-z0-9]+)$/.exec(n || ""); return m ? m[1].toLowerCase() : ""; };
const mb = (b) => +(b / 1e6).toFixed(2);

export function checkListingFile(f) {
  const issues = [];
  const name = String(f.name || "");
  const base = name.split(/[\\/]/).pop();
  const e = ext(base);
  if (!base) issues.push({ id: "missing_name", level: "fail", message: "A file has no name." });
  if (f.size_bytes != null) {
    if (f.size_bytes > E.maxFileBytes) issues.push({ id: "file_too_large", level: "fail", message: `${base} is ${mb(f.size_bytes)} MB; Etsy's limit is 20MB per file.`, fix: "Split it into several ZIPs, compress images/PDFs, or deliver a PDF with a download link. For video, compress to an exact size first.", ...ruleRef("etsy_digital", "max_file_size") });
    else if (f.size_bytes > E.maxFileBytes * 0.95) issues.push({ id: "file_near_limit", level: "warn", message: `${base} is ${mb(f.size_bytes)} MB, very close to Etsy's 20MB limit. Whether Etsy counts 20MB as 20,000,000 or 20,971,520 bytes is not stated.`, fix: "Leave headroom under 19 MB.", ...ruleRef("etsy_digital", "max_file_size") });
  }
  if (e && !E.allowedExtensions.includes(e)) issues.push({ id: "type_not_allowed", level: "fail", message: `.${e} is not on Etsy's supported file type list${e === "svg" ? " (SVG cut files must go inside a .zip)" : ""}.`, fix: e === "svg" ? "Put the SVG (plus DXF/PNG/EPS versions) into a .zip and upload the ZIP." : "Convert it to a supported type or put it inside a .zip.", ...ruleRef("etsy_digital", "allowed_types") });
  if (!e) issues.push({ id: "no_extension", level: "warn", message: `${base || "A file"} has no file extension, so buyers' devices may not know how to open it.` });
  if (base.length > E.maxNameLength) issues.push({ id: "name_too_long", level: "fail", message: `The name is ${base.length} characters; Etsy allows 70.`, fix: "Shorten the file name before upload (it can't be renamed afterwards).", ...ruleRef("etsy_digital", "file_names") });
  if (base && !NAME_OK.test(base)) issues.push({ id: "name_characters", level: "warn", message: `"${base}" contains characters outside Etsy's stated set (letters, numbers, periods, underscores, hyphens), e.g. spaces.`, fix: `Rename it, for example "${base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 70)}". Buyers see this exact name and it can't be edited later.`, ...ruleRef("etsy_digital", "file_names") });
  return { name: base, sizeBytes: f.size_bytes ?? null, extension: e || null, issues };
}

export function checkPackage({ zipBuffer = null, zipName = null, files = [], checkSvgs = false, maxSvgs = 10 } = {}) {
  const listingFiles = [];
  if (zipBuffer) listingFiles.push({ name: zipName || "package.zip", size_bytes: zipBuffer.length });
  for (const f of files) listingFiles.push(f);
  if (!listingFiles.length) throw new Error("Provide zip_url, zip_base64 or files.");
  const checks = [];
  if (listingFiles.length > E.maxFiles) checks.push({ id: "too_many_files", level: "fail", target: "etsy_digital", message: `${listingFiles.length} files; Etsy allows up to 5 per digital listing.`, fix: "Combine files into one or more ZIPs.", ...ruleRef("etsy_digital", "max_files") });
  const fileResults = listingFiles.map(checkListingFile);
  for (const fr of fileResults) for (const i of fr.issues) checks.push({ target: "etsy_digital", file: fr.name, ...i });

  let zip = null;
  if (zipBuffer) {
    const dir = readZipDirectory(zipBuffer);
    const files = dir.entries.filter((x) => !x.isDirectory);
    const byExt = {};
    for (const f of files) { const e = ext(f.name) || "(none)"; byExt[e] = (byExt[e] || 0) + 1; }
    const totalUncompressed = files.reduce((s, f) => s + f.uncompressedBytes, 0);
    const junk = files.filter((f) => JUNK.some((r) => r.test(f.name)));
    const encrypted = files.filter((f) => f.encrypted);
    const oddMethod = files.filter((f) => f.methodId !== 0 && f.methodId !== 8 && !f.encrypted);
    const unsafe = dir.entries.filter((f) => /^([A-Za-z]:|\/|\\)/.test(f.name) || /(^|[\\/])\.\.([\\/]|$)/.test(f.name));
    const nested = files.filter((f) => ["zip", "rar", "7z"].includes(ext(f.name)));
    const zipChecks = [];
    const general = { source: null, basis: "general file-delivery practice, not a published Etsy rule" };
    if (!files.length) zipChecks.push({ id: "empty_zip", level: "fail", message: "The ZIP contains no files.", ...general });
    if (encrypted.length) zipChecks.push({ id: "encrypted_entries", level: "fail", message: `${encrypted.length} password-protected file(s). Buyers can't open them without the password.`, fix: "Re-create the ZIP without a password.", ...general });
    if (oddMethod.length) zipChecks.push({ id: "unusual_compression", level: "warn", message: `${oddMethod.length} file(s) use ${[...new Set(oddMethod.map((f) => f.method))].join(", ")} compression. Built-in unzip tools on Windows, macOS and phones may not open these.`, fix: "Re-create the ZIP with standard (Deflate) compression, e.g. right-click > Compress / Send to > Compressed folder.", ...general });
    if (junk.length) zipChecks.push({ id: "junk_files", level: "warn", message: `${junk.length} system file(s) such as __MACOSX or .DS_Store. Buyers see them as clutter.`, fix: "Remove them before zipping (on a Mac, zip with a tool that skips resource forks, or delete __MACOSX).", examples: junk.slice(0, 5).map((f) => f.name), ...general });
    if (unsafe.length) zipChecks.push({ id: "unsafe_paths", level: "warn", message: `${unsafe.length} entr(ies) with absolute or "../" paths. Some unzip tools refuse or warn about these.`, examples: unsafe.slice(0, 5).map((f) => f.name), ...general });
    if (nested.length) zipChecks.push({ id: "nested_archives", level: "warn", message: `${nested.length} archive(s) inside the ZIP. Buyers have to unzip twice, and phones often can't.`, examples: nested.slice(0, 5).map((f) => f.name), ...general });
    if (totalUncompressed > 1e9) zipChecks.push({ id: "huge_uncompressed", level: "warn", message: `Unzips to ${(totalUncompressed / 1e9).toFixed(1)} GB.`, ...general });
    if (files.length && !files.some((f) => CUT_EXT.has(ext(f.name)))) zipChecks.push({ id: "no_design_files", level: "info", message: "No common design or cut-file types (SVG, DXF, PNG, EPS, PDF...) found.", ...general });
    if (byExt.svg && !byExt.dxf) zipChecks.push({ id: "no_dxf_for_silhouette", level: "info", message: "SVGs but no DXF. Silhouette Studio's free Basic Edition opens DXF but not SVG.", ...ruleRef("silhouette_studio", "svg_needs_designer_edition") });
    let svgReports = null;
    if (checkSvgs) {
      svgReports = [];
      const svgs = files.filter((f) => ext(f.name) === "svg" && !JUNK.some((r) => r.test(f.name)));
      for (const f of svgs.slice(0, maxSvgs)) {
        try {
          const r = analyzeSvg(inflateEntry(zipBuffer, f), { fileName: f.name });
          svgReports.push({ name: f.name, status: r.status, cricutPathEstimate: r.counts.cricutPathEstimate, problems: r.checks.filter((c) => c.level !== "info").map((c) => ({ id: c.id, level: c.level, message: c.message })) });
        } catch (e) { svgReports.push({ name: f.name, status: "error", error: e.message }); }
      }
      if (svgs.length > maxSvgs) zipChecks.push({ id: "svg_check_capped", level: "info", message: `Checked the first ${maxSvgs} of ${svgs.length} SVGs.` });
      const bad = svgReports.filter((r) => r.status === "fail" || r.status === "error");
      if (bad.length) zipChecks.push({ id: "svg_problems", level: "fail", message: `${bad.length} SVG(s) in the ZIP would fail Cricut Design Space checks.`, examples: bad.slice(0, 5).map((r) => r.name) });
    }
    for (const c of zipChecks) checks.push({ target: "zip", ...c });
    zip = {
      archiveBytes: dir.archiveBytes, zip64: dir.zip64, fileCount: files.length, folderCount: dir.entries.length - files.length,
      totalUncompressedBytes: totalUncompressed, byExtension: byExt,
      entries: dir.entries.slice(0, 500).map((x) => ({ name: x.name, isDirectory: x.isDirectory, compressedBytes: x.compressedBytes, uncompressedBytes: x.uncompressedBytes, method: x.method, encrypted: x.encrypted })),
      entriesTruncated: dir.entries.length > 500,
      svgReports,
    };
  }
  const status = checks.some((c) => c.level === "fail") ? "fail" : checks.some((c) => c.level === "warn") ? "warn" : "pass";
  return { status, listingFiles: fileResults, zip, checks, note: "The ZIP was listed from its table of contents, not extracted. Etsy rules are from Etsy Help; other notes are general practice and marked as such." };
}
