import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createSkillMentionProvider } from "../bb-plugin/skill-mention.ts";
import { resolveHostedSelection } from "../extensions/skill-gateway.ts";
import { HostedCatalogError, listHostedSkills } from "../src/hosted-catalog.ts";
import { libraryDir } from "../src/scan.ts";

const BODY = "---\nname: roma\ndescription: Tasks over MCP\n---\n\nDo the hosted work.";

async function fixtureServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const mcp = new McpServer({ name: "fixture-skills", version: "0.0.0" });
  mcp.registerTool("list_skills", { description: "List skills" }, async () => ({
    content: [{ type: "text", text: "roma" }],
    structuredContent: { result: [{ name: "roma", description: "Tasks over MCP" }] },
  }));
  mcp.registerTool("load_skill", { description: "Load one skill" }, async () => ({
    content: [{ type: "text", text: BODY }],
    structuredContent: { result: "Do the hosted work." },
  }));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => "fixture-session" });
  await mcp.connect(transport);
  const server = createServer(async (request, response) => {
    try {
      await transport.handleRequest(request, response);
    } catch (error) {
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain" }).end(message);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("fixture server has no port");
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
    }),
  };
}

function credentials(home: string): void {
  const dir = join(home, ".config", "skills-mcp");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "api_key"), "fixture-bearer\n");
  writeFileSync(join(dir, "cf_access"), "CF-Access-Client-Id: fixture-id\nCF-Access-Client-Secret: fixture-secret\n");
}

describe("hosted skills with no legacy library", () => {
  it("lists and loads from a hosted endpoint and fails clearly when it is down", async () => {
    const home = mkdtempSync(join(tmpdir(), "hosted-absent-"));
    const previousHome = process.env.HOME;
    process.env.HOME = home;
    credentials(home);
    const listed = await fixtureServer();
    const loaded = await fixtureServer();
    const client = new Client({ name: "hosted-absent-test", version: "0.0.0" });
    try {
      assert.equal(existsSync(libraryDir(home)), false);
      const skills = await listHostedSkills(listed.url);
      assert.deepEqual(skills, [{ name: "roma", description: "Tasks over MCP" }]);
      await client.connect(new StreamableHTTPClientTransport(new URL(loaded.url)));
      const selection = await resolveHostedSelection(client, "roma", "\\roma today", { name: "roma", start: 0, end: 5 });
      assert.equal(selection.includes("Selected skill: roma"), true);
      assert.equal(selection.includes("Do the hosted work."), true);
      const provider = createSkillMentionProvider(async (name, args) => {
        const result: unknown = await client.callTool({ name, arguments: args });
        const record = result && typeof result === "object" ? result as { isError?: boolean; content?: { type?: string; text?: string }[]; structuredContent?: unknown } : {};
        return { isError: record.isError === true, content: record.content, structuredContent: record.structuredContent };
      });
      assert.deepEqual(await provider.search({ query: "roma" }), [{ id: "roma", title: "roma", subtitle: "Tasks over MCP" }]);
      const resolved = await provider.resolve("roma");
      assert.equal(resolved.context.includes("Do the hosted work."), true);
      assert.equal(existsSync(libraryDir(home)), false);
      await assert.rejects(
        () => listHostedSkills("http://127.0.0.1:1/mcp"),
        (error: unknown) => error instanceof HostedCatalogError && /unavailable/.test(error.message) && /127\.0\.0\.1:1/.test(error.message),
      );
      assert.equal(existsSync(libraryDir(home)), false);
    } finally {
      await client.close().catch(() => {});
      await listed.close();
      await loaded.close();
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
    }
  });
});
