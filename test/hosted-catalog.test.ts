import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { publicError, rankHostedSkills } from "../src/hosted-catalog.ts";
import { listSkillEntries, parseSkillEntries } from "../src/skills-extension.ts";

test("skills/list entries parse names, descriptions and uris", () => {
  assert.deepEqual(
    parseSkillEntries({ skills: [{ uri: "skill://agents/roma/SKILL.md", frontmatter: { name: " roma ", description: "Tasks" } }, { uri: "skill://x/y/SKILL.md", frontmatter: { name: "" } }, { frontmatter: { name: "no-uri" } }] }),
    [{ name: "roma", description: "Tasks", uri: "skill://agents/roma/SKILL.md" }],
  );
  assert.throws(() => parseSkillEntries({}), /invalid response/);
  assert.throws(() => parseSkillEntries(null), /invalid response/);
});

test("gate ranking uses hosted names and descriptions", () => {
  const ranked = rankHostedSkills("schedule a meeting", [
    { name: "invoice", description: "pay a bill", uri: "skill://ops/invoice/SKILL.md" },
    { name: "calendar", description: "schedule a meeting", uri: "skill://ops/calendar/SKILL.md" },
  ], 5);
  assert.equal(ranked[0]?.name, "calendar");
  assert.equal(ranked[0]?.uri, "skill://ops/calendar/SKILL.md");
  assert.equal(rankHostedSkills("zzzz-unmatched", [{ name: "calendar", description: "schedule a meeting", uri: "skill://ops/calendar/SKILL.md" }]).length, 0);
});

test("catalog errors do not keep a bearer token", () => {
  assert.equal(publicError(new Error("Bearer secret-token catalog down")), "Bearer [redacted] catalog down");
});

test("listSkillEntries walks every page and stops on a runaway cursor", async () => {
  const entry = (name: string) => ({ uri: `skill://x/${name}/SKILL.md`, frontmatter: { name, description: name } });
  const cursors: unknown[] = [];
  const paged = { async request(req: { params: { cursor?: string } }) { cursors.push(req.params.cursor); return req.params.cursor ? { skills: [entry("b")] } : { skills: [entry("a")], nextCursor: "next" }; } };
  assert.deepEqual((await listSkillEntries(paged as never)).map((s) => s.name), ["a", "b"]);
  assert.deepEqual(cursors, [undefined, "next"]);
  const endless = { async request() { return { skills: [entry("a")], nextCursor: "again" }; } };
  await assert.rejects(() => listSkillEntries(endless as never), /more than 20 pages/);
});

test("the BB plugin keeps an identical copy of the skills-extension client", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.equal(read("../bb-plugin/skills-extension.ts"), read("../src/skills-extension.ts"));
});
