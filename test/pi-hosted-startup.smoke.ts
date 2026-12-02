// Opt-in only. The default `npm test` command does not run this file.
//
// SKILL_GATEWAY_PI_SMOKE=1 PI_CODING_AGENT_PACKAGE=<pi-coding-agent package root> npm run test:pi-smoke
//
// PI_CODING_AGENT_PACKAGE is the package root that contains dist/core/extensions.
// This file has no default path and reads no credential files itself.
//
// The smoke loads this extension through that package's loader and ExtensionRunner.
// It sends session_start, resources_discover for startup and reload, a second
// session_start, and one "\roma today" input. The extension then calls the hosted catalog.
// It does not launch the pi binary, the TUI, or print mode. It does not load Pi
// settings, auth, models, project skills, or the full session resource loader.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const extensionPath = fileURLToPath(new URL("../extensions/skill-gateway.ts", import.meta.url));
const smoke = process.env.SKILL_GATEWAY_PI_SMOKE === "1";

describe("Pi hosted startup smoke", () => {
  it("loads the extension through Pi and reads one hosted skill", { skip: smoke ? false : "set SKILL_GATEWAY_PI_SMOKE=1 and PI_CODING_AGENT_PACKAGE" }, async () => {
    const packageRoot = process.env.PI_CODING_AGENT_PACKAGE?.trim() ?? "";
    if (!packageRoot) throw new Error("PI_CODING_AGENT_PACKAGE must be the pi-coding-agent package root");
    const indexPath = join(packageRoot, "dist/core/extensions/index.js");
    const runnerPath = join(packageRoot, "dist/core/extensions/runner.js");
    assert.equal(existsSync(indexPath), true, "PI_CODING_AGENT_PACKAGE has no dist/core/extensions/index.js");
    assert.equal(existsSync(runnerPath), true, "PI_CODING_AGENT_PACKAGE has no dist/core/extensions/runner.js");

    const loader = await import(pathToFileURL(indexPath).href) as {
      createExtensionRuntime: () => unknown;
      loadExtensions: (paths: string[], cwd: string) => Promise<{ errors: unknown[]; extensions: unknown[]; runtime: unknown }>;
    };
    const runnerModule = await import(pathToFileURL(runnerPath).href) as {
      ExtensionRunner: new (extensions: unknown[], runtime: unknown, cwd: string, sessionManager: unknown, modelRegistry: unknown) => {
        onError: (listener: (error: { event?: string; error?: string }) => void) => void;
        emit: (event: unknown) => Promise<unknown>;
        emitResourcesDiscover: (cwd: string, reason: string) => Promise<{ skillPaths: unknown[] }>;
        emitInput: (text: string, images: undefined, source: string) => Promise<{ action?: string; text?: string } | undefined>;
      };
      emitSessionShutdownEvent: (runner: unknown, event: unknown) => Promise<unknown>;
    };

    const cwd = mkdtempSync(join(tmpdir(), "pi-startup-"));
    const errors: { event?: string; error?: string }[] = [];
    let runner: InstanceType<typeof runnerModule.ExtensionRunner> | undefined;
    try {
      const runtime = loader.createExtensionRuntime();
      const loaded = await loader.loadExtensions([extensionPath], cwd);
      assert.deepEqual(loaded.errors, []);
      runner = new runnerModule.ExtensionRunner(loaded.extensions, runtime, cwd, {
        getSessionId: () => "disposable-session",
      }, { registerProvider() {} });
      runner.onError((error) => { errors.push({ event: error.event, error: error.error }); });
      await runner.emit({ type: "session_start", reason: "startup" });
      const startup = await runner.emitResourcesDiscover(cwd, "startup");
      const reloadDiscover = await runner.emitResourcesDiscover(cwd, "reload");
      await runner.emit({ type: "session_start", reason: "reload" });
      const result = await runner.emitInput("\\roma today", undefined, "interactive");
      const action = result?.action ?? "";
      const text = action === "transform" ? result?.text ?? "" : "";
      assert.deepEqual(startup.skillPaths, []);
      assert.deepEqual(reloadDiscover.skillPaths, []);
      assert.equal(action, "transform");
      assert.equal(text.includes("Selected skill: roma"), true);
      assert.equal(text.includes("skill-gateway-selected-skill"), true);
      assert.equal(text.length > 200, true);
      assert.deepEqual(errors, []);
    } finally {
      if (runner) await runnerModule.emitSessionShutdownEvent(runner, { type: "session_shutdown", reason: "quit" }).catch(() => {});
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
