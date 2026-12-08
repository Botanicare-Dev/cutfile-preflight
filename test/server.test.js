import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleBody, TOOLS } from "../lib/server.js";
import { getSpecs, TARGETS } from "../lib/specs.js";
import { memorySnapshot } from "../lib/usage.js";
import { fetchPublicFile, isPrivateIp } from "../lib/fetch.js";

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
const call = (name, args, deps) => handleBody({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, deps);

test("initialize and tools/list", async () => {
  const init = await handleBody({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "Claude AI" }, capabilities: {} } });
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, "cutfile-preflight");
  const list = await handleBody({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t) => t.name), ["check_cut_file", "check_digital_package", "get_cut_specs"]);
  for (const t of TOOLS) assert.equal(t.annotations.readOnlyHint, true);
  assert.equal(await handleBody({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("check_cut_file via svg_text, base64 and a mocked URL", async () => {
  const a = await call("check_cut_file", { svg_text: fx("w3c-heart.svg").toString() });
  assert.equal(a.result.isError, false);
  assert.equal(a.result.structuredContent.status, "pass");
  const b = await call("check_cut_file", { svg_base64: fx("w3c-helloworld.svg").toString("base64") });
  assert.equal(b.result.structuredContent.status, "fail");
  const deps = { fetchPublicFile: async () => ({ buf: fx("generated-halftone-7500-paths.svg"), contentType: "image/svg+xml" }) };
  const c = await call("check_cut_file", { svg_url: "https://example.com/halftone.svg" }, deps);
  assert.equal(c.result.structuredContent.file.name, "halftone.svg");
  assert.match(c.result.content[0].text, /FAIL/);
});

test("check_digital_package via base64 and files list", async () => {
  const r = await call("check_digital_package", { zip_base64: fx("valid-cut-bundle.zip").toString("base64"), zip_file_name: "heart-cut-file.zip" });
  assert.equal(r.result.structuredContent.status, "pass");
  const f = await call("check_digital_package", { files: [{ name: "design.svg", size_bytes: 100 }] });
  assert.equal(f.result.structuredContent.status, "fail");
});

test("errors are friendly tool errors, not crashes", async () => {
  const e1 = await call("check_cut_file", {});
  assert.equal(e1.result.isError, true);
  assert.match(e1.result.content[0].text, /Provide svg_url/);
  const e2 = await call("check_cut_file", { svg_text: "<html>no</html>" });
  assert.equal(e2.result.isError, true);
  const e3 = await call("check_digital_package", { zip_base64: fx("not-a-zip.rar").toString("base64") });
  assert.match(e3.result.content[0].text, /not a ZIP/);
  const e4 = await call("check_cut_file", { svg_base64: "!!!" });
  assert.match(e4.result.content[0].text, /not valid base64/);
  const big = "A".repeat(5 * 1024 * 1024);
  const e5 = await call("check_cut_file", { svg_base64: big });
  assert.match(e5.result.content[0].text, /over 3 MB/);
  const e6 = await handleBody({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "nope" } });
  assert.equal(e6.error.code, -32602);
});

test("get_cut_specs: every rule has a source URL and a date", async () => {
  for (const id of Object.keys(TARGETS)) for (const r of getSpecs(id).rules) {
    assert.match(r.source, /^https:\/\//, `${id}.${r.id}`);
    assert.match(r.verified, /^\d{4}-\d{2}-\d{2}$/);
  }
  const r = await call("get_cut_specs", { target: "etsy_digital" });
  assert.equal(r.result.structuredContent.maxFiles, 5);
  const bad = await call("get_cut_specs", { target: "nope" });
  assert.equal(bad.result.isError, true);
});

test("tracking stores only event names, never inputs", async () => {
  await call("check_cut_file", { svg_text: fx("w3c-lineargradient2.svg").toString(), file_name: "secret-client-name.svg" });
  const snap = JSON.stringify(memorySnapshot());
  assert.match(snap, /tool:check_cut_file:ok/);
  assert.match(snap, /result:check_cut_file:fail/);
  assert.match(snap, /flag:pattern_or_gradient_fill/);
  assert.match(snap, /init:claude-ai/);
  assert.doesNotMatch(snap, /secret-client-name|example\.com|linearGradient/);
});

test("fetch safety: private hosts refused, size cap and timeout enforced", async () => {
  assert.equal(isPrivateIp("10.0.0.1"), true);
  assert.equal(isPrivateIp("169.254.169.254"), true);
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  await assert.rejects(fetchPublicFile("http://127.0.0.1/x.svg", { maxBytes: 100 }), /not a public/);
  await assert.rejects(fetchPublicFile("file:///etc/passwd", { maxBytes: 100 }), /Only http/);
  const lookupImpl = async () => [{ address: "93.184.216.34" }];
  const bigBody = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(80)); c.enqueue(new Uint8Array(80)); c.close(); } }), { status: 200 });
  await assert.rejects(fetchPublicFile("https://example.com/a.svg", { maxBytes: 100, fetchImpl: async () => bigBody(), lookupImpl }), /over/);
  const redirectToPrivate = async () => new Response(null, { status: 302, headers: { location: "http://10.1.2.3/x" } });
  await assert.rejects(fetchPublicFile("https://example.com/a.svg", { maxBytes: 100, fetchImpl: redirectToPrivate, lookupImpl: async (h) => [{ address: h === "example.com" ? "93.184.216.34" : "10.1.2.3" }] }), /not a public/);
  const slow = (u, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  await assert.rejects(fetchPublicFile("https://example.com/a.svg", { maxBytes: 100, timeoutMs: 50, fetchImpl: slow, lookupImpl }), /Timed out/);
});
