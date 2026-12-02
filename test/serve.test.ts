import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { libraryDir } from "../src/scan.ts";
import { MANAGEMENT_URL, start } from "../src/serve.ts";

async function listen(): Promise<{ server: Server; origin: string }> {
  const server = await start("127.0.0.1", 0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  assert.equal(address.address, "127.0.0.1");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

describe("retired dashboard listener", () => {
  it("points management at the hosted site and does not write a library", async () => {
    const home = mkdtempSync(join(tmpdir(), "serve-retired-"));
    const previousHome = process.env.HOME;
    const previousFlag = process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER;
    process.env.HOME = home;
    delete process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER;
    const { server, origin } = await listen();
    try {
      const page = await fetch(`${origin}/`);
      assert.equal(page.status, 200);
      assert.match(await page.text(), new RegExp(MANAGEMENT_URL.replace(".", "\\.")));
      const writes = [
        ["/api/targets", { name: "calendar", targets: ["one", "two", "three"] }],
        ["/api/preview", { name: "calendar", description: "schedule a meeting" }],
        ["/api/scan", { relative: ".claude/skills" }],
        ["/api/scan/remove", { paths: [join(home, ".claude", "skills", "notes")] }],
        ["/api/metadata", { name: "calendar", metadata: { owner: "local" } }],
        ["/api/settings/typesafe-key", { key: "local-secret" }],
      ] as const;
      for (const [path, body] of writes) {
        const response = await fetch(`${origin}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = await response.json();
        assert.equal(response.status, 410, path);
        assert.equal(payload.error, "dashboard_retired");
        assert.match(payload.message, /skills\.inhouse\.works/);
      }
      const skills = await fetch(`${origin}/api/skills`);
      assert.equal(skills.status, 410);
      assert.equal(existsSync(libraryDir(home)), false);
      assert.equal((await fetch(`${origin}/missing`)).status, 404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousFlag === undefined) delete process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER;
      else process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER = previousFlag;
    }
  });
});
