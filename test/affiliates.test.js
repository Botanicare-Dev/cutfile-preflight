import test from "node:test";
import assert from "node:assert/strict";
import { PARTNERS, linkSlots, affiliateBlock, cleanUrl, DISCLOSURE } from "../lib/affiliates.js";
import { handleBody } from "../lib/server.js";
import { readStats } from "../lib/usage.js";
import goHandler from "../api/go.js";

const rpc = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, params });
function mockRes() {
  const res = { statusCode: 200, headers: {}, body: undefined, redirected: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; return res; };
  res.send = (s) => { res.body = s; return res; };
  res.end = () => res;
  res.redirect = (c, url) => { res.statusCode = c; res.redirected = url; return res; };
  return res;
}
const AFF_ENVS = ["AFFILIATE_CREATIVE_FABRICA_URL", "AFFILIATE_CRICUT_URL", "AFFILIATE_XTOOL_URL"];
const withEnv = async (vars, fn) => {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
};
const ALL_EMPTY = Object.fromEntries(AFF_ENVS.map((k) => [k, undefined]));

test("affiliate slots: Creative Fabrica, Cricut, xTool (empty) plus sister link", async () => {
  await withEnv(ALL_EMPTY, () => {
    assert.deepEqual(PARTNERS.map((p) => p.env), AFF_ENVS);
    const s = linkSlots();
    assert.equal(s.creative_fabrica.url, ""); assert.equal(s.cricut.url, ""); assert.equal(s.xtool.url, "");
    assert.equal(s.pod_preflight.url, "https://pod-preflight.vercel.app");
    assert.equal(affiliateBlock("get_cut_specs"), null);
  });
});

test("only http(s) URLs are accepted", () => {
  assert.equal(cleanUrl("https://affiliates.xtool.com/?ref=1"), "https://affiliates.xtool.com/?ref=1");
  for (const bad of ["", "javascript:alert(1)", "ftp://x.com", "nope", "https://u:p@example.com/"]) assert.equal(cleanUrl(bad), "", bad);
});

test("results unchanged with empty affiliate slots (sister link not shown)", async () => {
  await withEnv(ALL_EMPTY, async () => {
    const r = await handleBody(rpc("tools/call", { name: "get_cut_specs", arguments: {} }));
    assert.doesNotMatch(r.result.content[0].text, /affiliate|pod-preflight/i);
    assert.equal(r.result.structuredContent.affiliate_links, undefined);
  });
});

test("configured affiliate links are listed after a disclosure via /go/ links", async () => {
  await withEnv({ ...ALL_EMPTY, AFFILIATE_CREATIVE_FABRICA_URL: "https://www.creativefabrica.com/?ref=SECRET", AFFILIATE_XTOOL_URL: "https://www.xtool.com/?ref=SECRET2" }, async () => {
    const r = await handleBody(rpc("tools/call", { name: "get_cut_specs", arguments: {} }));
    const text = r.result.content[0].text;
    assert.ok(text.indexOf(DISCLOSURE) > 0 && text.indexOf(DISCLOSURE) < text.indexOf("/go/creative_fabrica"));
    assert.match(text, /xTool .*affiliate link: https:\/\/cutfile-preflight\.vercel\.app\/go\/xtool/);
    assert.doesNotMatch(text, /SECRET/);
    assert.deepEqual(r.result.structuredContent.affiliate_links.map((l) => l.id), ["creative_fabrica", "xtool"]);
  });
});

test("/go/<id>: sister link redirects, affiliate 404 until set, clicks counted, HEAD not counted", async () => {
  await withEnv({ ...ALL_EMPTY, AFFILIATE_CRICUT_URL: "https://cricut.com/?utm_source=TEST" }, async () => {
    let res = mockRes();
    await goHandler({ method: "GET", url: "/api/go?id=pod_preflight" }, res);
    assert.equal(res.statusCode, 302); assert.equal(res.redirected, "https://pod-preflight.vercel.app");
    res = mockRes();
    await goHandler({ method: "GET", url: "/api/go?id=cricut" }, res);
    assert.equal(res.statusCode, 302); assert.equal(res.redirected, "https://cricut.com/?utm_source=TEST");
    res = mockRes();
    await goHandler({ method: "HEAD", url: "/api/go?id=cricut" }, res);
    assert.equal(res.statusCode, 302);
    res = mockRes();
    await goHandler({ method: "GET", url: "/api/go?id=xtool" }, res);
    assert.equal(res.statusCode, 404);
    res = mockRes();
    await goHandler({ method: "GET", url: "/api/go?id=constructor" }, res);
    assert.equal(res.statusCode, 404);
    const s = await readStats(1);
    assert.equal(s.byClick.cricut, 1);
    assert.equal(s.byClick.pod_preflight, 1);
  });
});

test("all CutFile tools are cut/file checks, so configured partners show on each, with disclosure", async () => {
  await withEnv({ ...ALL_EMPTY, AFFILIATE_CREATIVE_FABRICA_URL: "https://www.creativefabrica.com/ref/TEST/" }, async () => {
    for (const p of PARTNERS) assert.deepEqual(p.tools, ["check_cut_file", "check_digital_package", "get_cut_specs"]);
    const r = await handleBody(rpc("tools/call", { name: "get_cut_specs", arguments: {} }));
    assert.deepEqual(r.result.structuredContent.affiliate_links.map((l) => l.id), ["creative_fabrica"]);
    assert.equal(affiliateBlock("some_future_calculator"), null);
    assert.equal(affiliateBlock(undefined), null);
  });
});
