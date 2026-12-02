import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function readHeaders() {
  const directory = join(homedir(), ".config", "skills-mcp");
  const bearer = readFileSync(join(directory, "api_key"), "utf8").trim();
  const access = readFileSync(join(directory, "cf_access"), "utf8");
  const entries = Object.fromEntries(access.split(/\r?\n/).map((line) => /^(CF-Access-Client-Id|CF-Access-Client-Secret):\s*(.+)$/i.exec(line.trim())).filter(Boolean).map((match) => [match[1].toLowerCase(), match[2].trim()]));
  if (!bearer || !entries["cf-access-client-id"] || !entries["cf-access-client-secret"]) throw new Error("Missing skills MCP credentials");
  return { Authorization: `Bearer ${bearer}`, ...entries };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(JSON.stringify(readHeaders()));
