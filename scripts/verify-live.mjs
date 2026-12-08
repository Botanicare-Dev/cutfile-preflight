// Live verification against production: initialize, tools/list, and each tool with real inputs.
// Usage: node scripts/verify-live.mjs [baseUrl]
import { readFileSync } from "node:fs";
const base = process.argv[2] || "https://cutfile-preflight.vercel.app";
const fx = (f) => readFileSync(new URL(`../test/fixtures/${f}`, import.meta.url));
let id = 0;
async function rpc(method, params) {
  const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const j = await r.json();
  return { http: r.status, ...j };
}
const tool = async (name, args) => { const r = await rpc("tools/call", { name, arguments: args }); return r.result; };
const show = (label, r) => console.log(`\n## ${label}\nstatus=${r.structuredContent?.status ?? "-"} isError=${r.isError}\n${r.content[0].text.split("\n").slice(0, 8).join("\n")}`);

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live-verify", version: "1" } });
console.log("initialize:", init.http, init.result.serverInfo.name, init.result.protocolVersion);
const list = await rpc("tools/list", {});
console.log("tools/list:", list.result.tools.map((t) => t.name).join(", "));
const W3C = "https://dev.w3.org/SVG/tools/svgweb/samples/svg-files";
show("check_cut_file URL: Simple Icons GitHub (expect pass)", await tool("check_cut_file", { svg_url: "https://cdn.jsdelivr.net/npm/simple-icons@13.0.0/icons/github.svg" }));
show("check_cut_file URL: W3C heart (expect pass)", await tool("check_cut_file", { svg_url: `${W3C}/heart.svg` }));
show("check_cut_file URL: W3C helloworld (live text)", await tool("check_cut_file", { svg_url: `${W3C}/helloworld.svg` }));
show("check_cut_file URL: W3C image (linked image)", await tool("check_cut_file", { svg_url: `${W3C}/image.svg` }));
show("check_cut_file URL: W3C clippath", await tool("check_cut_file", { svg_url: `${W3C}/clippath.svg` }));
show("check_cut_file URL: W3C lineargradient2", await tool("check_cut_file", { svg_url: `${W3C}/lineargradient2.svg` }));
show("check_cut_file URL: W3C tiger (complex, under limit)", await tool("check_cut_file", { svg_url: `${W3C}/tiger.svg` }));
show("check_cut_file text: 7,500-path halftone (too many paths)", await tool("check_cut_file", { svg_text: fx("generated-halftone-7500-paths.svg").toString(), file_name: "halftone.svg" }));
show("check_cut_file base64: Canva-style embedded image", await tool("check_cut_file", { svg_base64: fx("canva-style-embedded-image.svg").toString("base64") }));
show("check_digital_package base64: valid bundle + SVG checks", await tool("check_digital_package", { zip_base64: fx("valid-cut-bundle.zip").toString("base64"), zip_file_name: "heart-cut-file.zip", check_svgs: true }));
show("check_digital_package base64: messy bundle", await tool("check_digital_package", { zip_base64: fx("messy-bundle.zip").toString("base64"), zip_file_name: "My Bundle 2026.zip", check_svgs: true }));
show("check_digital_package URL: real GitHub archive (feather icons)", await tool("check_digital_package", { zip_url: "https://codeload.github.com/feathericons/feather/zip/refs/tags/v4.29.2", zip_file_name: "feather-icons.zip", check_svgs: true }));
show("check_digital_package files: planned listing", await tool("check_digital_package", { files: [{ name: "Christmas Bundle SVG.svg", size_bytes: 3200000 }, { name: "printable.pdf", size_bytes: 24000000 }] }));
show("get_cut_specs etsy_digital", await tool("get_cut_specs", { target: "etsy_digital" }));
show("get_cut_specs (list)", await tool("get_cut_specs", {}));
show("error: private host refused", await tool("check_cut_file", { svg_url: "http://169.254.169.254/latest/meta-data" }));
show("error: HTML page, not SVG", await tool("check_cut_file", { svg_url: "https://example.com/" }));
show("error: not a ZIP (RAR)", await tool("check_digital_package", { zip_base64: fx("not-a-zip.rar").toString("base64") }));
