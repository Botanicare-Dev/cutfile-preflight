// SVG cut-file analysis without any XML library and without entity expansion.
// A small scanner walks the markup once, tracks inherited fill/stroke/visibility, counts shapes
// and unsupported items, and parses path data for open subpaths and tiny specks.
import { TARGETS, ruleRef } from "./specs.js";

export const SVG_LIMITS = { maxElements: 300000, maxPathDataChars: 20 * 1024 * 1024 };
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const NON_RENDERED = new Set(["defs", "clippath", "mask", "pattern", "symbol", "marker", "lineargradient", "radialgradient", "filter", "metadata", "title", "desc", "style", "script"]);
const TEXT = new Set(["text", "tspan", "textpath", "flowroot", "flowpara", "flowregion"]);
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export class SvgError extends Error {}

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return ""; } }
    return ENT[e.toLowerCase()] ?? m;
  });
}

function parseAttrs(src) {
  const out = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(src))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? "");
  return out;
}

function parseStyle(s) {
  const out = {};
  for (const part of String(s || "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

// Very small CSS reader: ".a, .b { fill: url(#g) }" and "#id {...}" and "path {...}".
function parseCss(css, into) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const props = parseStyle(m[2]);
    for (const sel of m[1].split(",")) {
      const k = sel.trim();
      if (/^[.#]?[\w-]+$/.test(k)) into[k] = { ...(into[k] || {}), ...props };
    }
  }
}

const urlRef = (v) => { const m = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/i.exec(v || ""); return m ? m[1] : null; };

const UNIT_TO_IN = { in: 1, mm: 1 / 25.4, cm: 1 / 2.54, pt: 1 / 72, pc: 1 / 6 };
function physical(v) {
  const m = /^\s*([\d.]+(?:e[-+]?\d+)?)\s*(in|mm|cm|pt|pc|px|%)?\s*$/i.exec(v || "");
  if (!m) return null;
  return { value: Number(m[1]), unit: (m[2] || "px").toLowerCase() };
}

// Path data -> subpaths with closed flag and an untransformed bounding box (endpoints and
// control points; good enough to spot specks).
export function parsePathData(d) {
  const subpaths = [];
  let i = 0; const s = String(d || ""); const n = s.length;
  let cmd = null, x = 0, y = 0, sx = 0, sy = 0, cur = null;
  const isCmd = (c) => /[MmLlHhVvCcSsQqTtAaZz]/.test(c);
  const skip = () => { while (i < n && /[\s,]/.test(s[i])) i++; };
  const num = () => {
    skip();
    const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(s.slice(i, i + 64));
    if (!m) return null;
    i += m[0].length; return Number(m[0]);
  };
  const flag = () => { skip(); const c = s[i]; if (c === "0" || c === "1") { i++; return Number(c); } return null; };
  const add = (px, py) => { if (!cur) return; cur.minX = Math.min(cur.minX, px); cur.maxX = Math.max(cur.maxX, px); cur.minY = Math.min(cur.minY, py); cur.maxY = Math.max(cur.maxY, py); };
  const start = (px, py) => { cur = { minX: px, maxX: px, minY: py, maxY: py, closed: false, segments: 0, sx: px, sy: py, ex: px, ey: py }; subpaths.push(cur); sx = px; sy = py; };
  let guard = 0;
  while (i < n) {
    if (++guard > 5_000_000) break;
    skip(); if (i >= n) break;
    if (isCmd(s[i])) { cmd = s[i++]; if (cmd === "Z" || cmd === "z") { if (cur) cur.closed = true; x = sx; y = sy; cur = null; continue; } }
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ensure = () => { if (!cur) start(x, y); };
    if (C === "M") {
      const a = num(), b = num(); if (a === null || b === null) break;
      x = rel ? x + a : a; y = rel ? y + b : b; start(x, y);
      cmd = rel ? "l" : "L"; continue;
    }
    if (C === "H" || C === "V") {
      const a = num(); if (a === null) { i++; continue; }
      ensure();
      if (C === "H") x = rel ? x + a : a; else y = rel ? y + a : a;
      add(x, y); cur.ex = x; cur.ey = y; cur.segments++; continue;
    }
    const counts = { L: 2, T: 2, S: 4, Q: 4, C: 6, A: 7 }[C];
    if (!counts) { i++; continue; }
    const v = [];
    for (let k = 0; k < counts; k++) {
      const val = C === "A" && (k === 3 || k === 4) ? flag() : num();
      if (val === null) break;
      v.push(val);
    }
    if (v.length < counts) { if (!isCmd(s[i] || "")) i++; continue; }
    ensure();
    if (C === "A") { x = rel ? x + v[5] : v[5]; y = rel ? y + v[6] : v[6]; add(x, y); cur.ex = x; cur.ey = y; }
    else {
      for (let k = 0; k < counts; k += 2) { const px = rel ? x + v[k] : v[k], py = rel ? y + v[k + 1] : v[k + 1]; add(px, py); if (k === counts - 2) { x = px; y = py; } }
    }
    cur.ex = x; cur.ey = y;
    cur.segments++;
  }
  // A subpath whose last point returns to its start is effectively closed.
  for (const sp of subpaths) {
    if (!sp.closed && sp.segments > 0 && Math.abs(sp.ex - sp.sx) < 1e-6 && Math.abs(sp.ey - sp.sy) < 1e-6) sp.closed = true;
    delete sp.sx; delete sp.sy; delete sp.ex; delete sp.ey;
  }
  return subpaths;
}

const analysePath = (d) => parsePathData(d);

function points(str) { return (String(str || "").match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(Number); }

export function analyzeSvg(input, { fileName = null } = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  let text = buf.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const head = text.slice(0, 2048).toLowerCase();
  if (buf[0] === 0x1f && buf[1] === 0x8b) throw new SvgError("This is a gzip-compressed SVGZ file. Save it as a plain .svg (Cricut Design Space uploads .svg and .dxf).");
  if (buf.subarray(0, 4).toString("latin1") === "PK\u0003\u0004") throw new SvgError("This is a ZIP file, not an SVG. Use check_digital_package for ZIPs (or unzip and check the .svg inside).");
  if (/^\s*<!doctype html|^\s*<html[\s>]/.test(head)) throw new SvgError("The link returned a web page, not an SVG file. Use a direct or public download link.");
  if (!head.includes("<svg")) throw new SvgError("This does not look like an SVG file (no <svg> element found near the start).");

  const counts = {
    renderedShapes: 0, shapesInDefs: 0, useElements: 0, subpaths: 0, compoundPaths: 0,
    textElements: 0, embeddedRasterImages: 0, linkedImages: 0, embeddedSvgImages: 0,
    clipPathsDefined: 0, clipPathsUsed: 0, masksDefined: 0, masksUsed: 0,
    gradientsDefined: 0, patternsDefined: 0, paintServerFills: 0,
    strokeOnlyShapes: 0, openSubpaths: 0, tinySpecks: 0, hiddenElements: 0,
    groups: 0, scripts: 0, foreignObjects: 0, filters: 0, elements: 0,
  };
  const ids = new Map(); // id -> tag
  const paintRefs = []; // ids referenced from fill/stroke
  const clipRefs = []; const maskRefs = [];
  const css = {};
  const shapeBoxes = []; // {w,h}
  let root = null; let invalid = null; let entityDecl = false; let truncated = false;
  const stack = [{ tag: "#doc", fill: "#000", stroke: "none", hidden: false, nonRendered: false }];

  let i = 0; const n = text.length;
  let styleText = null;
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (styleText !== null) styleText += text.slice(i, lt);
    if (text.startsWith("<!--", lt)) { const e = text.indexOf("-->", lt + 4); if (e < 0) { invalid = "Unclosed comment."; break; } i = e + 3; continue; }
    if (text.startsWith("<![CDATA[", lt)) { const e = text.indexOf("]]>", lt + 9); if (e < 0) { invalid = "Unclosed CDATA section."; break; } if (styleText !== null) styleText += text.slice(lt + 9, e); i = e + 3; continue; }
    if (text.startsWith("<?", lt)) { const e = text.indexOf("?>", lt + 2); if (e < 0) { invalid = "Unclosed processing instruction."; break; } i = e + 2; continue; }
    if (text.startsWith("<!", lt)) {
      // DOCTYPE, possibly with an internal subset [...]
      let j = lt + 2, depth = 0;
      for (; j < n; j++) { const c = text[j]; if (c === "[") depth++; else if (c === "]") depth--; else if (c === ">" && depth <= 0) break; }
      const decl = text.slice(lt, j + 1);
      if (/<!ENTITY/i.test(decl)) { entityDecl = true; break; }
      i = j + 1; continue;
    }
    // find tag end honouring quotes
    let j = lt + 1, q = null;
    for (; j < n; j++) { const c = text[j]; if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === ">") break; }
    if (j >= n) { invalid = "A tag is not closed (file may be truncated)."; break; }
    const raw = text.slice(lt + 1, j);
    i = j + 1;
    if (raw[0] === "/") {
      const name = raw.slice(1).trim().toLowerCase().replace(/^svg:/, "");
      const top = stack[stack.length - 1];
      if (top.tag !== name) { invalid = `Mismatched closing tag </${name}> (expected </${top.tag}>).`; break; }
      if (name === "style" && styleText !== null) { parseCss(styleText, css); styleText = null; }
      stack.pop();
      continue;
    }
    const selfClose = raw.endsWith("/");
    const body = selfClose ? raw.slice(0, -1) : raw;
    const nm = /^([^\s/>]+)/.exec(body);
    if (!nm) { invalid = "Malformed tag."; break; }
    const tag = nm[1].toLowerCase().replace(/^svg:/, "");
    if (++counts.elements > SVG_LIMITS.maxElements) { truncated = true; break; }
    const a = parseAttrs(body.slice(nm[1].length));
    const parent = stack[stack.length - 1];
    if (!root) { if (tag !== "svg") { invalid = `The root element is <${tag}>, not <svg>.`; break; } root = a; }
    if (a.id) ids.set(a.id, tag);
    const st = parseStyle(a.style);
    const fromCss = { ...(css[tag] || {}) };
    for (const c of String(a.class || "").split(/\s+/).filter(Boolean)) Object.assign(fromCss, css[`.${c}`] || {});
    if (a.id && css[`#${a.id}`]) Object.assign(fromCss, css[`#${a.id}`]);
    const prop = (k) => st[k] ?? fromCss[k] ?? a[k];
    const fill = prop("fill") ?? parent.fill;
    const stroke = prop("stroke") ?? parent.stroke;
    const display = prop("display"); const vis = prop("visibility");
    const hidden = parent.hidden || display === "none" || vis === "hidden" || prop("opacity") === "0";
    const nonRendered = parent.nonRendered || NON_RENDERED.has(tag);
    const clip = prop("clip-path"); const mask = prop("mask");
    if (urlRef(clip)) clipRefs.push(urlRef(clip));
    if (urlRef(mask)) maskRefs.push(urlRef(mask));
    if (tag === "lineargradient" || tag === "radialgradient") counts.gradientsDefined++;
    if (tag === "pattern") counts.patternsDefined++;
    if (tag === "clippath") counts.clipPathsDefined++;
    if (tag === "mask") counts.masksDefined++;
    if (tag === "g") counts.groups++;
    if (tag === "script") counts.scripts++;
    if (tag === "foreignobject") counts.foreignObjects++;
    if (tag === "filter") counts.filters++;
    if (TEXT.has(tag) && !nonRendered && (tag === "text" || tag === "flowroot")) counts.textElements++;
    if (tag === "image") {
      const href = a.href ?? a["xlink:href"] ?? "";
      if (/^data:image\/svg/i.test(href)) counts.embeddedSvgImages++;
      else if (/^data:/i.test(href)) counts.embeddedRasterImages++;
      else if (href) counts.linkedImages++;
    }
    if (tag === "use" && !nonRendered) counts.useElements++;
    if (SHAPES.has(tag)) {
      if (nonRendered) counts.shapesInDefs++;
      else {
        counts.renderedShapes++;
        if (hidden) counts.hiddenElements++;
        const fRef = urlRef(fill), sRef = urlRef(stroke);
        if (fRef) paintRefs.push(fRef);
        if (sRef && stroke !== "none") paintRefs.push(sRef);
        const noFill = String(fill).trim() === "none" || prop("fill-opacity") === "0";
        const hasStroke = stroke && String(stroke).trim() !== "none";
        if (noFill && hasStroke) counts.strokeOnlyShapes++;
        if (tag === "path") {
          const d = a.d || "";
          const subs = analysePath(d.length > SVG_LIMITS.maxPathDataChars ? d.slice(0, SVG_LIMITS.maxPathDataChars) : d);
          counts.subpaths += subs.length;
          if (subs.length > 1) counts.compoundPaths++;
          for (const sp of subs) {
            shapeBoxes.push({ w: sp.maxX - sp.minX, h: sp.maxY - sp.minY });
            if (!sp.closed && sp.segments > 0 && noFill) counts.openSubpaths++;
          }
        } else if (tag === "polyline" || tag === "line") {
          counts.subpaths++;
          const p = tag === "line" ? [Number(a.x1) || 0, Number(a.y1) || 0, Number(a.x2) || 0, Number(a.y2) || 0] : points(a.points);
          const xs = p.filter((_, k) => k % 2 === 0), ys = p.filter((_, k) => k % 2 === 1);
          if (xs.length) shapeBoxes.push({ w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
          const closed = xs.length > 2 && xs[0] === xs[xs.length - 1] && ys[0] === ys[ys.length - 1];
          if (!closed && noFill) counts.openSubpaths++;
        } else {
          counts.subpaths++;
          const w = tag === "rect" ? Number(a.width) : tag === "circle" ? 2 * Number(a.r) : 2 * Number(a.rx);
          const h = tag === "rect" ? Number(a.height) : tag === "circle" ? 2 * Number(a.r) : 2 * Number(a.ry);
          if (tag === "polygon") { const p = points(a.points); const xs = p.filter((_, k) => k % 2 === 0), ys = p.filter((_, k) => k % 2 === 1); if (xs.length) shapeBoxes.push({ w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }); }
          else if (Number.isFinite(w) && Number.isFinite(h)) shapeBoxes.push({ w, h });
        }
      }
    }
    if (tag === "style" && !selfClose) styleText = "";
    if (!selfClose) stack.push({ tag, fill, stroke, hidden, nonRendered });
  }

  if (entityDecl) throw new SvgError("This SVG declares XML entities (<!ENTITY>). For safety it was not parsed. Re-export it from your design app as a plain SVG.");
  if (!root) throw new SvgError(invalid || "No <svg> root element found.");
  if (!invalid && !truncated && stack.length > 1) invalid = `The file ends before </${stack[stack.length - 1].tag}> is closed (truncated or broken file).`;

  // Resolve references
  const paintIds = new Set(paintRefs);
  counts.paintServerFills = paintRefs.filter((r) => /gradient|pattern/.test(ids.get(r) || "")).length;
  counts.clipPathsUsed = clipRefs.filter((r) => ids.get(r) === "clippath").length;
  counts.masksUsed = maskRefs.filter((r) => ids.get(r) === "mask").length;

  // Size
  const vb = points(root.viewbox);
  const viewBox = vb.length === 4 ? { minX: vb[0], minY: vb[1], width: vb[2], height: vb[3] } : null;
  const w = physical(root.width), h = physical(root.height);
  let physicalSize = null;
  if (w && h && UNIT_TO_IN[w.unit] && UNIT_TO_IN[h.unit]) physicalSize = { widthIn: +(w.value * UNIT_TO_IN[w.unit]).toFixed(3), heightIn: +(h.value * UNIT_TO_IN[h.unit]).toFixed(3) };
  const span = viewBox ? Math.max(viewBox.width, viewBox.height) : Math.max(w?.unit !== "%" ? w?.value || 0 : 0, h?.unit !== "%" ? h?.value || 0 : 0);
  if (span > 0) { const tiny = span * 0.002; counts.tinySpecks = shapeBoxes.filter((b) => Number.isFinite(b.w) && Number.isFinite(b.h) && b.w <= tiny && b.h <= tiny).length; }

  const cricutPathEstimate = counts.renderedShapes + counts.useElements;
  const checks = [];
  const C = "cricut_design_space";
  const add = (id, level, target, message, fix, extra = {}) => checks.push({ id, level, target, message, ...(fix ? { fix } : {}), ...extra });
  const cricutRef = (rid) => ruleRef(C, rid);

  if (invalid) add("invalid_xml", "fail", "any", `The SVG is not well-formed: ${invalid}`, "Re-export the file from your design app. A broken file usually fails to upload anywhere.");
  if (truncated) add("too_complex_to_analyse", "fail", "any", `The file has more than ${SVG_LIMITS.maxElements.toLocaleString("en-US")} elements, so analysis stopped. That is far over Cricut's 5,000-path limit.`, "Simplify the artwork: combine same-colour shapes, delete specks, or split it into several files.", cricutRef("max_paths"));

  const limit = TARGETS[C].rules.find((r) => r.id === "max_paths").limit;
  if (cricutPathEstimate > limit) add("too_many_paths", "fail", C, `About ${cricutPathEstimate.toLocaleString("en-US")} shapes. Design Space rejects SVGs with more than ${limit.toLocaleString("en-US")} paths ("File Too Large").`, "Reduce the number of separate shapes: combine same-colour pieces that don't touch into compound paths, delete specks and duplicates, re-trace with fewer colours, or split the design into several SVGs. Shrinking kilobytes alone does not help.", { count: cricutPathEstimate, limit, ...cricutRef("max_paths") });
  else if (cricutPathEstimate > limit * 0.9) add("near_path_limit", "warn", C, `About ${cricutPathEstimate.toLocaleString("en-US")} shapes, close to Design Space's ${limit.toLocaleString("en-US")}-path limit. How Design Space counts compound paths and clones is not published, so it may still fail.`, "Combine or remove shapes to leave headroom.", { count: cricutPathEstimate, limit, ...cricutRef("max_paths") });
  if (counts.shapesInDefs > 0 && counts.shapesInDefs + cricutPathEstimate > limit && cricutPathEstimate <= limit) add("defs_push_over_limit", "warn", C, `${counts.shapesInDefs.toLocaleString("en-US")} more shapes sit in <defs>/clip paths/masks. Counting them too goes over ${limit}.`, "Delete unused definitions (Inkscape: File > Clean Up Document).", cricutRef("max_paths"));

  if (counts.textElements > 0) add("live_text", "fail", C, `${counts.textElements} live text element(s). Design Space does not accept editable text in an SVG.`, "Convert text to shapes before export: Illustrator Type > Create Outlines, Inkscape Path > Object to Path, Affinity Layer > Convert to Curves, Canva: flatten or use a vector export that outlines text.", { count: counts.textElements, ...cricutRef("no_live_text") });
  if (counts.clipPathsUsed + counts.masksUsed > 0) add("clipping_paths", "fail", C, `${counts.clipPathsUsed} clip path(s) and ${counts.masksUsed} mask(s) are applied to artwork. Design Space does not accept clipping paths.`, "Release clipping masks and flatten into single shapes (Illustrator Pathfinder; Inkscape Path > Intersection/Difference). Canva frames export as clip paths.", { count: counts.clipPathsUsed + counts.masksUsed, ...cricutRef("no_clipping_paths") });
  else if (counts.clipPathsDefined + counts.masksDefined > 0) add("unused_clip_defs", "warn", C, `${counts.clipPathsDefined + counts.masksDefined} clip path/mask definition(s) present but not applied.`, "Remove unused definitions to be safe (Inkscape: File > Clean Up Document).", cricutRef("no_clipping_paths"));
  if (counts.paintServerFills > 0) add("pattern_or_gradient_fill", "fail", C, `${counts.paintServerFills} shape(s) use a gradient or pattern fill. Design Space only accepts flat colour fills in SVGs.`, "Replace gradients and patterns with flat colours, or export as PNG and use Print Then Cut.", { count: counts.paintServerFills, ...cricutRef("no_pattern_fills") });
  else if (counts.gradientsDefined + counts.patternsDefined > 0) add("unused_paint_defs", "warn", C, `${counts.gradientsDefined + counts.patternsDefined} gradient/pattern definition(s) present but not used by any shape.`, "Remove unused definitions to be safe.", cricutRef("no_pattern_fills"));
  if (counts.embeddedRasterImages > 0) add("embedded_raster_image", "fail", C, `${counts.embeddedRasterImages} embedded raster image(s) (PNG/JPEG inside the SVG). Design Space does not accept raster images inside an SVG; it can import as a single black box or be rejected.`, "Remove photos/raster elements from the cut file. For printed artwork, export as PNG/JPG and use Print Then Cut.", { count: counts.embeddedRasterImages, ...cricutRef("no_embedded_raster") });
  if (counts.linkedImages > 0) add("linked_image", "fail", C, `${counts.linkedImages} linked image(s) that live outside the file. Design Space cannot read linked images.`, "Embed or remove the linked images, or export as PNG/JPG for Print Then Cut.", { count: counts.linkedImages, ...cricutRef("no_linked_images") });
  if (counts.embeddedSvgImages > 0) add("embedded_svg_image", "warn", C, `${counts.embeddedSvgImages} SVG image(s) embedded via <image>. Design Space may not read them.`, "Paste the vector shapes directly into the document instead of placing them as an image.", cricutRef("no_linked_images"));

  // General cutting guidance (not from a platform article; marked as such)
  const general = { source: null, basis: "general cutting-file practice, not a published platform rule" };
  if (counts.strokeOnlyShapes > 0) add("stroke_only_shapes", "warn", C, `${counts.strokeOnlyShapes} outline-only shape(s) (fill none, stroke set). The cut follows the path line itself; the stroke's thickness is not cut.`, "If the outline's thickness matters, convert the stroke to a path (Illustrator Object > Path > Outline Stroke; Inkscape Path > Stroke to Path).", { count: counts.strokeOnlyShapes, ...general });
  if (counts.openSubpaths > 0) add("open_paths", "warn", C, `${counts.openSubpaths} open path(s). Open lines cut or score as lines and do not separate a closed piece.`, "Close shapes that should be cut out (join end points), or keep them open only if they are meant as score/draw lines.", { count: counts.openSubpaths, ...general });
  if (counts.tinySpecks > 0) add("tiny_specks", "warn", C, `${counts.tinySpecks} tiny shape(s) under 0.2% of the artwork's size (stray points or auto-trace specks). They add paths and clutter the cut.`, "Delete specks (Illustrator Select > Object > Stray Points; increase speckle/noise filtering when tracing).", { count: counts.tinySpecks, ...general });
  if (counts.hiddenElements > 0) add("hidden_shapes", "warn", C, `${counts.hiddenElements} hidden shape(s) (display:none, visibility:hidden or opacity 0) are still in the file.`, "Delete hidden layers before exporting.", { count: counts.hiddenElements, ...general });
  if (counts.scripts + counts.foreignObjects > 0) add("scripts_or_foreign_content", "warn", "any", `${counts.scripts} script(s) and ${counts.foreignObjects} foreignObject element(s). Cutting software ignores or rejects these.`, "Re-export a plain SVG without scripts or embedded HTML.", general);
  if (counts.filters > 0) add("filters", "info", C, `${counts.filters} filter effect(s) (blur, shadow...). Cut files ignore visual effects.`, null, general);
  if (counts.useElements > 0) add("clones", "info", C, `${counts.useElements} <use> clone(s). They were counted as shapes; some apps import clones differently.`, "Unlink clones (Inkscape Edit > Clone > Unlink Clone) if shapes go missing after upload.", general);
  if (!viewBox) add("no_viewbox", "warn", "any", "No viewBox attribute, so apps may guess the artwork's scale.", "Re-export with a viewBox (most apps add it by default; Inkscape: Document Properties > Scale).", general);
  if (cricutPathEstimate === 0 && !invalid && !truncated) add("no_shapes", "fail", "any", "No visible vector shapes were found, so there is nothing to cut.", "Check that the artwork is vector (not only an embedded picture) and not entirely hidden.", general);

  const silhouette = { ...ruleRef("silhouette_studio", "svg_needs_designer_edition"), note: "Silhouette Studio Basic (free) cannot open SVG; Designer Edition or higher can. Offer a DXF too if you sell to Silhouette users." };
  const worst = checks.some((c) => c.level === "fail") ? "fail" : checks.some((c) => c.level === "warn") ? "warn" : "pass";
  return {
    status: worst,
    file: { name: fileName, bytes: buf.length, width: root.width ?? null, height: root.height ?? null, viewBox, physicalSize, generator: /inkscape/i.test(text.slice(0, 4000)) ? "Inkscape" : /illustrator/i.test(text.slice(0, 4000)) ? "Adobe Illustrator" : null },
    counts: { ...counts, cricutPathEstimate },
    checks,
    targets: { cricut_design_space: worst, silhouette_studio: silhouette },
    note: "Measured from the file against Cricut's published upload rules plus general cutting practice. Design Space's exact counting is not published, so this is a strong preflight, not a guarantee of upload.",
  };
}
