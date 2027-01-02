import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { testAndSaveKey } from "../src/keys.mjs";
import { stepFromHash } from "../src/steps.mjs";

test("a hash picks the guide screen", () => {
  const ids = ["tmdb", "", "mdblist"];
  assert.equal(stepFromHash("#mdblist", ids), 2);
  assert.equal(stepFromHash("#2", ids), 1);
  for (const bad of ["", "#", "#9", "#0", "#nope"]) assert.equal(stepFromHash(bad, ids), 0);
});

test("a rejected key is never saved", async () => {
  const sent = [];
  const send = async (msg) => { sent.push(msg.type); return { ok: false, code: "invalid_key" }; };
  const result = await testAndSaveKey("TMDB", "nope", send);
  assert.equal(result.ok, false);
  assert.deepEqual(sent, ["testKey"]);
});

test("an accepted key is saved to its own field", async () => {
  const sent = [];
  const send = async (msg) => { sent.push(msg); return { ok: true }; };
  assert.equal((await testAndSaveKey("MDBList", "abc", send)).ok, true);
  assert.deepEqual(sent[1], { type: "saveSettings", mdblistKey: "abc", mdblistVerified: true });
});

test("every picture in the guide is shipped", () => {
  const html = readFileSync(new URL("../guide.html", import.meta.url), "utf8");
  const images = [...html.matchAll(/src="(guide\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(images.length, 12);
  for (const src of images) assert.ok(existsSync(new URL(`../${src}`, import.meta.url)), src);
});
