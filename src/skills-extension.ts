import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ReadResourceResultSchema, ResultSchema } from "@modelcontextprotocol/sdk/types.js";

/**
 * Client side of the MCP skills extension (io.modelcontextprotocol/skills): `skills/list` for names and
 * descriptions, `resources/read` for the text. SDK 1.30 has no helper, so these are plain protocol requests.
 */
export type SkillEntry = { name: string; description: string; uri: string };
export type RequestOptions = { signal?: AbortSignal; timeout?: number };

const MAX_PAGES = 20;

export function parseSkillEntries(page: unknown): SkillEntry[] {
  const skills = (page as { skills?: unknown } | null)?.skills;
  if (!Array.isArray(skills)) throw new Error("skills/list returned an invalid response");
  return skills.flatMap((item): SkillEntry[] => {
    if (!item || typeof item !== "object") return [];
    const { uri, frontmatter } = item as { uri?: unknown; frontmatter?: { name?: unknown; description?: unknown } };
    const name = typeof frontmatter?.name === "string" ? frontmatter.name.trim() : "";
    if (typeof uri !== "string" || !uri || !name) return [];
    return [{ name, description: typeof frontmatter?.description === "string" ? frontmatter.description : "", uri }];
  });
}

/** Every skill the server serves, walking all pages. */
export async function listSkillEntries(client: Pick<Client, "request">, options: RequestOptions = {}): Promise<SkillEntry[]> {
  const entries: SkillEntry[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await client.request({ method: "skills/list", params: cursor ? { cursor } : {} }, ResultSchema, options) as { nextCursor?: unknown };
    entries.push(...parseSkillEntries(result));
    if (typeof result.nextCursor !== "string" || !result.nextCursor) return entries;
    cursor = result.nextCursor;
  }
  throw new Error(`skills/list returned more than ${MAX_PAGES} pages`);
}

/** The SKILL.md text behind one skills/list uri. */
export async function readSkillText(client: Pick<Client, "request">, uri: string, options: RequestOptions = {}): Promise<string> {
  const result = await client.request({ method: "resources/read", params: { uri } }, ReadResourceResultSchema, options);
  const first = result.contents[0];
  if (!first || !("text" in first) || typeof first.text !== "string" || !first.text.trim()) throw new Error(`resources/read returned no text for ${uri}`);
  return first.text;
}
