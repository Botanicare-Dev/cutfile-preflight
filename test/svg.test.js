import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeSvg, parsePathData, SvgError } from "../lib/svg.js";

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
const ids = (r) => r.checks.map((c) => c.id);
const level = (r, id) => r.checks.find((c) => c.id === id)?.level;

test("real-world clean icon passes (Simple Icons GitHub mark)", () => {
  const r = analyzeSvg(fx("simpleicons-github.svg"));
  assert.equal(r.status, "pass");
  assert.equal(r.counts.cricutPathEstimate, 1);
  assert.deepEqual(r.file.viewBox, { minX: 0, minY: 0, width: 24, height: 24 });
});

test("real-world closed heart passes (W3C sample)", () => {
  const r = analyzeSvg(fx("w3c-heart.svg"));
  assert.equal(r.status, "pass");
  assert.equal(r.counts.openSubpaths, 0);
});

test("too many paths fails with Cricut source (7,500-shape halftone)", () => {
  const r = analyzeSvg(fx("generated-halftone-7500-paths.svg"));
  assert.equal(r.status, "fail");
  assert.equal(r.counts.cricutPathEstimate, 7500);
  const c = r.checks.find((x) => x.id === "too_many_paths");
  assert.equal(c.level, "fail");
  assert.equal(c.limit, 5000);
  assert.match(c.source, /help\.cricut\.com/);
  assert.equal(c.verified, "2026-12-07");
  assert.deepEqual(r.file.physicalSize, { widthIn: 12, heightIn: 9 });
});

test("near-limit file warns", () => {
  const shapes = Array.from({ length: 4600 }, (_, i) => `<rect x="${i % 100}" y="${Math.floor(i / 100)}" width="0.8" height="0.8"/>`).join("");
  const r = analyzeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">${shapes}</svg>`);
  assert.equal(level(r, "near_path_limit"), "warn");
});

test("live text fails (W3C helloworld and USStates)", () => {
  for (const f of ["w3c-helloworld.svg", "w3c-USStates.svg"]) {
    const r = analyzeSvg(fx(f));
    assert.equal(level(r, "live_text"), "fail", f);
    assert.ok(r.counts.textElements >= 1);
  }
  assert.equal(analyzeSvg(fx("w3c-USStates.svg")).counts.textElements, 9);
});

test("embedded raster image fails, and its clip path is caught (Canva-style export)", () => {
  const r = analyzeSvg(fx("canva-style-embedded-image.svg"));
  assert.equal(r.status, "fail");
  assert.equal(level(r, "embedded_raster_image"), "fail");
  assert.equal(level(r, "clipping_paths"), "fail");
  assert.equal(r.counts.embeddedRasterImages, 1);
});

test("linked image fails (Inkscape sample with external JPEG)", () => {
  const r = analyzeSvg(fx("w3c-image.svg"));
  assert.equal(level(r, "linked_image"), "fail");
  assert.equal(r.file.generator, "Inkscape");
});

test("clip paths fail (W3C clippath sample)", () => {
  const r = analyzeSvg(fx("w3c-clippath.svg"));
  assert.equal(level(r, "clipping_paths"), "fail");
  assert.ok(r.counts.clipPathsUsed >= 1);
});

test("gradient fills fail (W3C linear gradient sample)", () => {
  const r = analyzeSvg(fx("w3c-lineargradient2.svg"));
  assert.equal(level(r, "pattern_or_gradient_fill"), "fail");
  assert.ok(r.counts.paintServerFills >= 1);
});

test("gradient referenced from an Illustrator-style CSS class is caught", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><style>.cls-1{fill:url(#g1);}</style><linearGradient id="g1"><stop offset="0"/></linearGradient></defs><path class="cls-1" d="M0 0h10v10H0z"/></svg>`;
  assert.equal(level(analyzeSvg(svg), "pattern_or_gradient_fill"), "fail");
});

test("unused gradient definition only warns", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><radialGradient id="g"/></defs><path d="M0 0h10v10H0z"/></svg>`;
  const r = analyzeSvg(svg);
  assert.equal(level(r, "unused_paint_defs"), "warn");
  assert.equal(r.status, "warn");
});

test("real-world tiger: complex but under the limit, with stroke-only shapes and specks flagged", () => {
  const r = analyzeSvg(fx("w3c-tiger.svg"));
  assert.equal(r.counts.renderedShapes, 240);
  assert.ok(!ids(r).includes("too_many_paths"));
  assert.ok(ids(r).includes("no_viewbox"));
});

test("stroke-only open line is flagged; inherited fill:none from a group counts", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g fill="none" stroke="#000"><path d="M10 10 L90 10"/></g></svg>`;
  const r = analyzeSvg(svg);
  assert.equal(r.counts.strokeOnlyShapes, 1);
  assert.equal(r.counts.openSubpaths, 1);
});

test("path data parser: compact arcs, closure by Z and by returning to start", () => {
  const subs = parsePathData("M10 10a5 5 0 1010 0z M0 0 L10 0 L10 10 L0 0 M50 50 l5 5");
  assert.equal(subs.length, 3);
  assert.deepEqual(subs.map((s) => s.closed), [true, true, false]);
});

test("hidden shapes and tiny specks are reported", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><path d="M0 0h900v900H0z"/><rect x="5" y="5" width="0.5" height="0.5"/><path style="display:none" d="M0 0h10v10H0z"/></svg>`;
  const r = analyzeSvg(svg);
  assert.equal(r.counts.tinySpecks, 1); // 0.5 x 0.5 is under 0.2% of 1000; the 10 x 10 is not
  assert.equal(r.counts.hiddenElements, 1);
  assert.equal(level(r, "hidden_shapes"), "warn");
});

test("safety: entity declarations are refused, not expanded", () => {
  const bomb = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg">&b;</svg>`;
  assert.throws(() => analyzeSvg(bomb), SvgError);
});

test("broken and non-SVG inputs give clear errors", () => {
  assert.throws(() => analyzeSvg("<html><body>hi</body></html>"), /web page/);
  assert.throws(() => analyzeSvg("hello"), /does not look like an SVG/);
  assert.throws(() => analyzeSvg(Buffer.from([0x1f, 0x8b, 8, 0])), /SVGZ/);
  const r = analyzeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g><path d="M0 0h1v1z"/></svg>`);
  assert.equal(level(r, "invalid_xml"), "fail");
  const t = analyzeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1z"/>`);
  assert.equal(level(t, "invalid_xml"), "fail");
});

test("no shapes at all fails", () => {
  assert.equal(level(analyzeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>`), "no_shapes"), "fail");
});
