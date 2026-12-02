import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createExtensionRuntime, loadExtensions } from "/Users/robert/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/index.js";
import { emitSessionShutdownEvent, ExtensionRunner } from "/Users/robert/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/runner.js";

const extensionPath = fileURLToPath(new URL("../extensions/skill-gateway.ts", import.meta.url));

describe("Pi hosted startup", () => {
  it("starts, reloads, and loads a hosted skill without a discovery error", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-startup-"));
    const errors: { event?: string; error?: string }[] = [];
    try {
      const runtime = createExtensionRuntime();
      const loaded = await loadExtensions([extensionPath], cwd);
      assert.deepEqual(loaded.errors, []);
      const runner = new ExtensionRunner(loaded.extensions, runtime, cwd, {
        getSessionId: () => "disposable-session",
      }, { registerProvider() {} });
      runner.onError((error: { event?: string; error?: string }) => { errors.push({ event: error.event, error: error.error }); });
      await runner.emit({ type: "session_start", reason: "startup" });
      const startup = await runner.emitResourcesDiscover(cwd, "startup");
      const reloadDiscover = await runner.emitResourcesDiscover(cwd, "reload");
      await runner.emit({ type: "session_start", reason: "reload" });
      const result = await runner.emitInput("\\roma today", undefined, "interactive");
      const text = result?.action === "transform" ? result.text : "";
      assert.deepEqual(startup.skillPaths, []);
      assert.deepEqual(reloadDiscover.skillPaths, []);
      assert.equal(result?.action, "transform");
      assert.equal(text.includes("Selected skill: roma"), true);
      assert.equal(text.includes("skill-gateway-selected-skill"), true);
      assert.equal(text.length > 200, true);
      assert.deepEqual(errors, []);
      await emitSessionShutdownEvent(runner, { type: "session_shutdown", reason: "quit" });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
