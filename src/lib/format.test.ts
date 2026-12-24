import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCents, formatCountdown, formatLevel, formatOdds } from "./format.ts";

test("odds always add to 100%", () => {
  assert.deepEqual(formatOdds(0.485), ["49%", "51%"]);
  assert.deepEqual(formatOdds(0.995), [">99%", "<1%"]);
  for (let yes = 0.01; yes <= 0.99; yes += 0.005) {
    const [up, down] = formatOdds(yes).map((text) => Number.parseInt(text, 10));
    assert.equal(up + down, 100, String(yes));
  }
});

test("cents, countdowns and levels", () => {
  assert.equal(formatCents(0.62), "62");
  assert.equal(formatCents(0.0655), "6.6");
  assert.equal(formatCents(undefined), "–");
  assert.equal(formatCountdown(125_000), "02:05");
  assert.equal(formatCountdown(3 * 3_600_000 + 60_000), "3h 01m");
  assert.equal(formatLevel(48_311.4), "48,311");
  assert.equal(formatLevel(0.0505), "0.0505");
});
