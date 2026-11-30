import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Credentials = { bearer: string; id: string; secret: string };

export function parseCredentials(bearer: string, access: string): Credentials {
  const env: Record<string, string> = {};
  const bare: string[] = [];
  for (const raw of access.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^(CF-Access-Client-Id|CF-Access-Client-Secret):\s*(.+)$/i.exec(line);
    if (header) { env[header[1]!.toLowerCase()] = header[2]!.trim(); continue; }
    const entry = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (entry) env[entry[1]!] = entry[2]!.trim();
    else bare.push(line);
  }
  const result = { bearer: bearer.trim(), id: env["cf-access-client-id"] || env.CF_ACCESS_CLIENT_ID || env.client_id || bare[0] || "", secret: env["cf-access-client-secret"] || env.CF_ACCESS_CLIENT_SECRET || env.client_secret || bare[1] || "" };
  if (!result.bearer || !result.id || !result.secret) throw new Error("missing credentials");
  return result;
}

export function readCredentials(): Credentials {
  const dir = join(homedir(), ".config", "skills-mcp");
  return parseCredentials(readFileSync(join(dir, "api_key"), "utf8"), readFileSync(join(dir, "cf_access"), "utf8"));
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function suggestions(value: unknown): string[] {
  const result = object(value);
  if (!result || result.isError === true) throw new Error("tool error");
  let data: unknown = result.structuredContent ?? result.result;
  if (data === undefined && Array.isArray(result.content)) {
    const content = result.content.map(object).filter((item) => item?.type === "text" && typeof item.text === "string").map((item) => item!.text).join("");
    try { data = JSON.parse(content); } catch { throw new Error("invalid tool response"); }
  }
  const wrapped = object(data);
  const items = Array.isArray(data) ? data : wrapped?.suggestions ?? wrapped?.result;
  if (!Array.isArray(items)) throw new Error("invalid suggestions");
  return items.map(object).flatMap((item) => typeof item?.name === "string" && item.name.trim() ? [item.name.trim()] : []);
}

export async function suggestSkills(prompt: string, credentials: Credentials, fetcher: typeof fetch = fetch, url = process.env.SKILLS_MCP_URL?.trim() || "https://skills.inhouse.works/mcp"): Promise<string[]> {
  const signal = AbortSignal.timeout(7_000);
  const headers: Record<string, string> = { authorization: `Bearer ${credentials.bearer}`, "cf-access-client-id": credentials.id, "cf-access-client-secret": credentials.secret, "content-type": "application/json", accept: "application/json, text/event-stream" };
  let session = "";
  async function call(method: string, params: object, notification = false): Promise<unknown> {
    const response = await fetcher(url, { method: "POST", headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", ...(notification ? {} : { id: 1 }), method, params }), signal });
    if (!response.ok) throw new Error("MCP HTTP error");
    session = response.headers.get("mcp-session-id") || session;
    if (notification) return;
    const raw = await response.text();
    const text = raw.trim().startsWith("{") ? raw : raw.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5).trim();
    if (!text) throw new Error("empty MCP response");
    const envelope = object(JSON.parse(text));
    if (!envelope || envelope.error || !("result" in envelope)) throw new Error("invalid MCP response");
    return envelope.result;
  }
  await call("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "skill-gateway", version: "1.0.0" } });
  await call("notifications/initialized", {}, true);
  return suggestions(await call("tools/call", { name: "suggest_skills", arguments: { task: prompt, k: 3 } }));
}
