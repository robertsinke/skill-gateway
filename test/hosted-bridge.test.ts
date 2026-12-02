import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

test("Codex bridge forwards authenticated MCP calls and reports failures", () => {
  const root = mkdtempSync(join(tmpdir(), "hosted-bridge-test-"));
  try {
    const credentials = join(root, ".config", "skills-mcp");
    mkdirSync(credentials, { recursive: true });
    writeFileSync(join(credentials, "api_key"), "fixture-bearer");
    writeFileSync(join(credentials, "cf_access"), "CF-Access-Client-Id: fixture-id\nCF-Access-Client-Secret: fixture-secret\n");
    const mock = join(root, "fetch.mjs");
    writeFileSync(mock, `globalThis.fetch = async (url, options) => {
      if (url !== "https://skills.inhouse.works/mcp" || options.headers.Authorization !== "Bearer fixture-bearer" || options.headers["cf-access-client-id"] !== "fixture-id" || options.headers["cf-access-client-secret"] !== "fixture-secret" || options.redirect !== "error") throw Error("bad request");
      const message = JSON.parse(options.body);
      if (message.method === "notifications/initialized") {
        if (options.headers["mcp-session-id"] !== "fixture-session") throw Error("missing session");
        return new Response(null, { status: 202 });
      }
      if (message.method === "fail") return new Response(null, { status: 403 });
      const result = message.method === "initialize" ? { protocolVersion: "2025-03-26" } : { tools: [{ name: "list_skills" }] };
      return new Response("data: " + JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n\\n", { headers: { "content-type": "text/event-stream", "mcp-session-id": "fixture-session" } });
    };`);
    const requests = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { jsonrpc: "2.0", id: 3, method: "fail", params: {} },
    ];
    const bridge = resolve(".agents/plugins/skill-gateway/scripts/hosted-bridge.mjs");
    const env = { ...process.env, HOME: root };
    delete env.NO_COLOR;
    const run = spawnSync(process.execPath, ["--import", pathToFileURL(mock).href, bridge], {
      env, input: requests.map((item) => JSON.stringify(item)).join("\n") + "\n", encoding: "utf8", timeout: 10_000,
    });
    assert.equal(run.status, 0, run.stderr);
    const replies = run.stdout.trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(replies.map((item) => item.id), [1, 2, 3]);
    assert.equal(replies[1].result.tools[0].name, "list_skills");
    assert.equal(replies[2].error.code, -32603);
    assert.equal(run.stderr, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
