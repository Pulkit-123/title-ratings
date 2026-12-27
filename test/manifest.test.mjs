import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readText(relPath) {
  return readFileSync(join(ROOT, relPath), "utf8");
}

test("manifest.json is valid MV3 with minimum permissions and existing files", () => {
  const manifest = JSON.parse(readText("manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.deepEqual(manifest.host_permissions, [
    "https://api.themoviedb.org/*",
    "https://api.mdblist.com/*",
  ]);
  assert.deepEqual(manifest.content_scripts[0].matches, ["https://www.netflix.com/*"]);
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.doesNotMatch(`${manifest.name} ${manifest.description}`, /trim|omdb/i);
  assert.doesNotMatch(JSON.stringify(manifest), /omdb/i);

  const referencedFiles = [
    manifest.background.service_worker,
    manifest.options_page,
    manifest.action.default_popup,
    "popup.css",
    "popup.js",
    "theme.css",
    ...manifest.content_scripts[0].js,
    ...manifest.content_scripts[0].css,
  ];
  for (const rel of referencedFiles) {
    assert.equal(existsSync(join(ROOT, rel)), true, `missing file referenced in manifest: ${rel}`);
  }
});

test("every declared manifest icon exists and has a valid PNG signature", () => {
  const manifest = JSON.parse(readText("manifest.json"));
  const iconPaths = new Set([
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {}),
  ]);
  assert.ok(iconPaths.size >= 3, "expected declared icons");
  for (const rel of iconPaths) {
    const fullPath = join(ROOT, rel);
    assert.equal(existsSync(fullPath), true, `missing icon file: ${rel}`);
    const bytes = readFileSync(fullPath);
    assert.ok(bytes.length >= 8, `icon file too short: ${rel}`);
    assert.deepEqual(bytes.subarray(0, 8), PNG_SIGNATURE, `invalid PNG signature: ${rel}`);
  }
});

test("options.html carries exact TMDB notice, MDBList credit, and privacy line without OMDb", () => {
  const html = readText("options.html");
  assert.match(html, /This extension uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB\./);
  assert.match(html, /Data via MDBList/);
  assert.match(html, /https:\/\/mdblist\.com/);
  assert.match(html, /only title names are sent to TMDB and TMDB IDs to MDBList/i);
  assert.match(html, /chrome\.storage\.local/);
  assert.doesNotMatch(html, /omdb/i);
  assert.doesNotMatch(html, /CC BY-NC 4\.0/);
});

test("popup.html includes setup status, toggle, About link, and a Sponsor link", () => {
  const html = readText("popup.html");
  assert.match(html, /popup-enabled/);
  assert.match(html, /options\.html#about/);
  assert.match(html, /href="https:\/\/github\.com\/sponsors\/Pulkit-123"/);
  assert.match(html, /PkA Studios/);
  assert.doesNotMatch(html, /omdb/i);
});

test("extension source files never use innerHTML", () => {
  const files = [
    "background.js",
    "content.js",
    "options.js",
    "popup.js",
    "src/match.mjs",
    "src/clients.mjs",
    "src/resolver.mjs",
  ];
  for (const rel of files) {
    assert.doesNotMatch(readText(rel), /\.innerHTML\b/, `innerHTML found in ${rel}`);
  }
});
