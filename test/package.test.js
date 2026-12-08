import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkPackage, checkListingFile } from "../lib/package.js";
import { readZipDirectory, ZipError } from "../lib/zip.js";

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
const level = (r, id) => r.checks.find((c) => c.id === id)?.level;

test("valid cut bundle ZIP passes and lists entries without extracting", () => {
  const r = checkPackage({ zipBuffer: fx("valid-cut-bundle.zip"), zipName: "heart-cut-file.zip", checkSvgs: true });
  assert.equal(r.status, "pass", JSON.stringify(r.checks));
  assert.equal(r.zip.fileCount, 4);
  assert.deepEqual(r.zip.byExtension, { svg: 2, dxf: 1, txt: 1 });
  assert.equal(r.zip.svgReports.length, 2);
  assert.ok(r.zip.svgReports.every((s) => s.status === "pass"));
  assert.ok(r.zip.entries.every((e) => e.method === "deflate"));
});

test("messy bundle: junk files, nested ZIP, LZMA, bad SVGs and a name with spaces", () => {
  const r = checkPackage({ zipBuffer: fx("messy-bundle.zip"), zipName: "My Bundle 2026.zip", checkSvgs: true });
  assert.equal(r.status, "fail");
  assert.equal(level(r, "junk_files"), "warn");
  assert.equal(level(r, "nested_archives"), "warn");
  assert.equal(level(r, "unusual_compression"), "warn");
  assert.equal(level(r, "name_characters"), "warn");
  assert.equal(level(r, "svg_problems"), "fail");
  const lz = r.zip.svgReports.find((s) => s.name.endsWith("big-lzma.svg"));
  assert.equal(lz.status, "error");
  assert.match(lz.error, /lzma/);
});

test("password-protected entry fails", () => {
  const r = checkPackage({ zipBuffer: fx("encrypted-flag.zip"), zipName: "secret.zip" });
  assert.equal(level(r, "encrypted_entries"), "fail");
});

test("ZIP64 archive is read", () => {
  const d = readZipDirectory(fx("zip64-bundle.zip"));
  assert.equal(d.entries.length, 1);
  assert.equal(d.entries[0].name, "star.svg");
});

test("truncated ZIP and RAR give clear errors", () => {
  assert.throws(() => readZipDirectory(fx("truncated.zip")), ZipError);
  assert.throws(() => readZipDirectory(fx("not-a-zip.rar")), /not a ZIP|RAR/);
});

test("listing-level Etsy rules: count, size, type, name", () => {
  const files = Array.from({ length: 6 }, (_, i) => ({ name: `part-${i}.zip`, size_bytes: 1000 }));
  assert.equal(level(checkPackage({ files }), "too_many_files"), "fail");
  assert.equal(checkListingFile({ name: "big.zip", size_bytes: 25_000_000 }).issues[0].id, "file_too_large");
  assert.equal(checkListingFile({ name: "near.zip", size_bytes: 19_500_000 }).issues[0].id, "file_near_limit");
  const svg = checkListingFile({ name: "design.svg", size_bytes: 1000 });
  assert.equal(svg.issues[0].id, "type_not_allowed");
  assert.match(svg.issues[0].source, /help\.etsy\.com/);
  assert.equal(checkListingFile({ name: `${"a".repeat(71)}.zip` }).issues[0].id, "name_too_long");
  assert.equal(checkListingFile({ name: "Good_Name-1.pdf", size_bytes: 10 }).issues.length, 0);
});

test("SVGs without a DXF get a Silhouette note", () => {
  const r = checkPackage({ zipBuffer: fx("messy-bundle.zip"), zipName: "x.zip" });
  assert.equal(level(r, "no_dxf_for_silhouette"), "info");
});
