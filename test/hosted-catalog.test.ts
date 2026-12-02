import assert from "node:assert/strict";
import test from "node:test";
import { HostedCatalogError, parseHostedSkills, publicError, rankHostedSkills } from "../src/hosted-catalog.ts";

test("a hosted skill list parses names and descriptions", () => {
  assert.deepEqual(parseHostedSkills({ structuredContent: { result: [{ name: " roma ", description: "Tasks" }, { name: "", description: "skip" }] } }), [{ name: "roma", description: "Tasks" }]);
  assert.throws(() => parseHostedSkills({ isError: true }), HostedCatalogError);
  assert.throws(() => parseHostedSkills({ structuredContent: { result: {} } }), /invalid skill list/);
});

test("gate ranking uses hosted names and descriptions", () => {
  const ranked = rankHostedSkills("schedule a meeting", [
    { name: "invoice", description: "pay a bill" },
    { name: "calendar", description: "schedule a meeting" },
  ], 5);
  assert.equal(ranked[0]?.name, "calendar");
  assert.equal(rankHostedSkills("zzzz-unmatched", [{ name: "calendar", description: "schedule a meeting" }]).length, 0);
});

test("catalog errors do not keep a bearer token", () => {
  assert.equal(publicError(new Error("Bearer secret-token catalog down")), "Bearer [redacted] catalog down");
});
