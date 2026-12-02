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

