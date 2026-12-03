import assert from "node:assert/strict";
import test from "node:test";
import { createSkillMentionProvider, SKILL_MENTION_MARKER, type SkillsSource } from "../bb-plugin/skill-mention.ts";

const PLAN = "skill://product/plan/SKILL.md";

test("mentions search the hosted catalog and read the selected skill", async () => {
  const reads: string[] = [];
  const source: SkillsSource = {
    async list() { return [{ name: "plan", description: "Plan work", uri: PLAN }, { name: "other", description: "Other", uri: "skill://x/other/SKILL.md" }]; },
    async read(uri) { reads.push(uri); return "---\nname: plan\ndescription: Plan work\n---\n\nMake a plan."; },
  };
  const provider = createSkillMentionProvider(source);
  const items = await provider.search({ query: "plan" });
  assert.deepEqual(items, [{ id: encodeURIComponent(PLAN), title: "plan", subtitle: "Plan work" }]);
  assert.deepEqual(await provider.resolve(items[0]!.id), { context: `${SKILL_MENTION_MARKER}\nplan\n\nMake a plan.` });
  assert.deepEqual(reads, [PLAN]);
});

test("mentions refuse ids that are not skill uris", async () => {
  const provider = createSkillMentionProvider({ async list() { return []; }, async read() { throw new Error("must not read"); } });
  for (const id of ["plan", encodeURIComponent("https://example.com/SKILL.md"), encodeURIComponent("skill://a/b/other.md"), "%E0%A4%A"]) {
    await assert.rejects(() => provider.resolve(id), /Invalid selected skill reference/, id);
  }
});

test("mentions surface hosted failures", async () => {
  const provider = createSkillMentionProvider({ async list() { throw new Error("catalog down"); }, async read() { throw new Error("read failed"); } });
  await assert.rejects(() => provider.search({ query: "plan" }), /catalog down/);
  await assert.rejects(() => provider.resolve(encodeURIComponent(PLAN)), /read failed/);
});
