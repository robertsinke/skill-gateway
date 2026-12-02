import { SKILL_MENTION_MARKER } from "./explicit-skill-prompt.ts";
export { explicitSkillPrompt, SKILL_MENTION_MARKER } from "./explicit-skill-prompt.ts";

export type GatewayToolResult = {
  isError?: boolean;
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: unknown;
};

export type GatewayToolCall = (name: "list_skills" | "load_skill", args: Record<string, unknown>) => Promise<GatewayToolResult>;

type Suggestion = { name: string; description: string };

function suggestionsFrom(result: GatewayToolResult, query: string): Suggestion[] {
  if (result.isError) throw new Error("Hosted skills search failed");
  const text = result.content?.find((item) => item.type === "text")?.text;
  let data: unknown;
  try { data = result.structuredContent ?? JSON.parse(text ?? ""); } catch { throw new Error("Invalid hosted skills list"); }
  if (data && typeof data === "object" && !Array.isArray(data) && "result" in data) data = data.result;
  if (!Array.isArray(data)) throw new Error("Invalid hosted skills list");
  const needle = query.toLowerCase();
  return data.flatMap((item): Suggestion[] =>
    item && typeof item === "object" && typeof item.name === "string" && item.name.length <= 200 && typeof item.description === "string"
      && (item.name.toLowerCase().includes(needle) || item.description.toLowerCase().includes(needle))
      ? [{ name: item.name, description: item.description }] : [],
  ).slice(0, 20);
}

function readContentFrom(result: GatewayToolResult): string {
  if (result.isError) throw new Error("Hosted skills could not read the selected skill");
  const text = result.content?.find((item) => item.type === "text")?.text;
  if (!text) throw new Error("Hosted skills returned no skill content");
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/u, "").trim();
}

/** BB's mention contract supplies only metadata while searching and resolves one body at send time. */
export function createSkillMentionProvider(callTool: GatewayToolCall) {
  return {
    id: "skill-library",
    label: "Skills",
    triggers: ["~"] as const,
    async search({ query }: { query: string }) {
      const result = await callTool("list_skills", {});
      return suggestionsFrom(result, query).map(({ name, description }) => ({
        id: encodeURIComponent(name),
        title: name,
        subtitle: description,
      }));
    },
    async resolve(itemId: string) {
      let name: string;
      try {
        name = decodeURIComponent(itemId);
      } catch {
        throw new Error("Invalid selected skill reference");
      }
      if (!name || name.length > 200) throw new Error("Invalid selected skill reference");
      const result = await callTool("load_skill", { skill_id: name });
      const body = readContentFrom(result);
      if (!body) throw new Error(`Skill ${JSON.stringify(name)} has no instructions`);
      return { context: `${SKILL_MENTION_MARKER}\n${name}\n\n${body}` };
    },
  };
}
