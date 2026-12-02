import assert from "node:assert/strict";
import test from "node:test";
import { createSkillMentionProvider, SKILL_MENTION_MARKER, type GatewayToolCall } from "../bb-plugin/skill-mention.ts";

test("mentions search the hosted catalog and load the selected skill", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const callTool: GatewayToolCall = async (name, args) => {
    calls.push({ name, args });
    if (name === "list_skills") return { structuredContent: { result: [{ name: "plan", description: "Plan work" }, { name: "other", description: "Other" }] } };
    return { content: [{ type: "text", text: "---\nname: plan\ndescription: Plan work\n---\n\nMake a plan." }] };
  };
  const provider = createSkillMentionProvider(callTool);
  const items = await provider.search({ query: "plan" });
  assert.deepEqual(items, [{ id: "plan", title: "plan", subtitle: "Plan work" }]);
  assert.deepEqual(await provider.resolve("plan"), { context: `${SKILL_MENTION_MARKER}\nplan\n\nMake a plan.` });
  assert.deepEqual(calls, [{ name: "list_skills", args: {} }, { name: "load_skill", args: { skill_id: "plan" } }]);
});

test("mentions surface hosted tool failures", async () => {
  const provider = createSkillMentionProvider(async () => ({ isError: true }));
  await assert.rejects(() => provider.search({ query: "plan" }), /Hosted skills search failed/);
  await assert.rejects(() => provider.resolve("plan"), /could not read/);
});
