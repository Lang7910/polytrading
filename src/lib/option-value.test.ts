import assert from "node:assert/strict";
import { test } from "node:test";
import { dearness } from "./option-value.ts";

test("dearness ranks the gap to the model against the same distance to expiry", () => {
  assert.equal(dearness(0.9, 0.5, 7)?.level, "dear");
  assert.equal(dearness(0.9, 0.5, 7)?.rank, 1);
  assert.equal(dearness(0.3, 0.5, 7)?.level, "cheap");
  // A month out the market usually stays below the model, a day out it does not.
  const [day, month] = [dearness(0.5, 0.5, 1)!, dearness(0.5, 0.5, 30)!];
  assert.equal(day.level, "usual");
  assert.equal(month.level, "dear");
  assert.ok(month.rank > day.rank);
});

test("distances that were not measured get no verdict", () => {
  assert.equal(dearness(0.5, 0.5, 0.5), null);
  assert.equal(dearness(0.5, 0.5, 90), null);
});
