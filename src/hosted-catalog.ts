import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readCredentials } from "./hosted-credentials.ts";
import { rank, type Document } from "./rank.ts";
import { listSkillEntries } from "./skills-extension.ts";

export const HOSTED_SKILLS_MCP = "https://skills.inhouse.works/mcp";

export type HostedSkill = { name: string; description: string; uri: string };

export class HostedCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostedCatalogError";
  }
}

export function publicError(error: unknown): string {
  const text = error instanceof Error ? error.message : "request failed";
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/cf-access-client-secret['":=\s]+\S+/gi, "cf-access-client-secret [redacted]")
    .replace(/cf-access-client-id['":=\s]+\S+/gi, "cf-access-client-id [redacted]");
}

export function rankHostedSkills(query: string, skills: HostedSkill[], limit = 5): HostedSkill[] {
  const documents: Document[] = skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    path: skill.uri,
  }));
  return rank(query, documents, limit).map((hit) => ({
    name: hit.document.name,
    description: hit.document.description,
    uri: hit.document.path,
  }));
}

export async function listHostedSkills(url = HOSTED_SKILLS_MCP): Promise<HostedSkill[]> {
  const credentials = readCredentials();
  const client = new Client({ name: "skill-gateway-hosted-catalog", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: {
      headers: {
        authorization: `Bearer ${credentials.bearer}`,
        "cf-access-client-id": credentials.id,
        "cf-access-client-secret": credentials.secret,
      },
    },
  });
  try {
    await client.connect(transport);
    const skills = await listSkillEntries(client, { timeout: 10_000 });
    if (skills.length === 0) throw new HostedCatalogError(`Hosted skill catalog at ${url} returned no skills.`);
    return skills;
  } catch (error) {
    if (error instanceof HostedCatalogError) throw error;
    throw new HostedCatalogError(`Hosted skill catalog at ${url} is unavailable. ${publicError(error)}`);
  } finally {
    await client.close().catch(() => {});
  }
}
