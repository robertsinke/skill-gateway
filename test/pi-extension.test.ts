import { useFixtureCredentials } from "./fixtures/pi-credentials.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import extension, { CATALOG_LOADING_STATUS, NATIVE_DISCOVERY_STATUS, applyBackslashCompletion, fixedHeightAutocompleteItems, parseSuggestions, resolveHostedSelection } from "../extensions/skill-gateway.ts";
import { promptDigest } from "../src/usage-events.ts";

useFixtureCredentials();

describe("Pi skill picker extension", () => {
  it("registers live backslash autocomplete and input dispatch", () => {
    const events: string[] = [];
    const handlers = new Map<string, (...args: any[]) => unknown>();
    const servers: string[] = [];
    const commands: string[] = [];
    extension({
      registerMcpServer(name: string) { servers.push(name); },
      registerCommand(name: string) { commands.push(name); },
      on(event: string, handler: (...args: any[]) => unknown) { events.push(event); handlers.set(event, handler); },
    } as never);
    assert.ok(events.includes("before_agent_start"));
    assert.ok(events.includes("agent_start"));
    assert.ok(events.includes("turn_end"));
    assert.ok(commands.includes("skill-gate"));
    assert.ok(commands.includes("skill-feedback"));

    assert.deepEqual(servers, ["skill_gateway"]);
    assert.deepEqual(events.sort(), ["agent_start", "before_agent_start", "input", "message_start", "resources_discover", "session_shutdown", "session_start", "tool_execution_end", "tool_execution_start", "turn_end"]);
    assert.deepEqual(handlers.get("resources_discover")!({ cwd: process.cwd(), reason: "startup" }), { skillPaths: [] });
    assert.deepEqual(handlers.get("resources_discover")!({ cwd: process.cwd(), reason: "reload" }), { skillPaths: [] });
  });

  it("waits for a delayed catalog, then retries after a startup failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-local-root-"));
    mkdirSync(join(root, "local-only-skill"));
    writeFileSync(join(root, "local-only-skill", "SKILL.md"), "---\nname: local-only-skill\ndescription: a private local skill\n---\n", "utf8");
    const eventsPath = join(root, "events.jsonl");
    const prompt = "please schedule a meeting";
    writeFileSync(eventsPath, `${JSON.stringify({
      event_type: "gate_decision", session_id: "session-hosted", prompt_sha256: promptDigest(prompt),
      candidate_names: ["calendar"], gate_status: "pass", timestamp: "2026-12-02T18:00:00.000Z",
    })}\n`);
    const previousRoot = process.env.SKILL_GATEWAY_ROOT;
    const previousEvents = process.env.SKILL_GATEWAY_EVENTS;
    process.env.SKILL_GATEWAY_ROOT = root;
    process.env.SKILL_GATEWAY_EVENTS = eventsPath;
    const statuses: string[] = [];
    const notices: string[] = [];
    const handlers = new Map<string, (...args: any[]) => unknown>();
    const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
    let release: ((skills: { name: string; description: string }[]) => void) | undefined;
    let mode: "delay" | "fail" | "ready" = "delay";
    const hosted = [{ name: "calendar", description: "schedule a meeting" }, { name: "invoice", description: "pay a bill" }];
    try {
      extension({
        registerMcpServer() {},
        registerCommand(name: string, command: { handler: (args: string, ctx: any) => Promise<void> }) { commands.set(name, command); },
        on(event: string, handler: (...args: any[]) => unknown) { handlers.set(event, handler); },
      } as never, {
        listSkills() {
          if (mode === "delay") return new Promise((resolve) => { release = resolve; });
          if (mode === "fail") return Promise.reject(new Error("startup outage"));
          return Promise.resolve(hosted);
        },
      });
      const ctx = {
        hasUI: true,
        mode: "tui",
        sessionManager: { getSessionId: () => "session-hosted" },
        ui: {
          setStatus(key: string, status?: string) { statuses.push(`${key}:${status ?? ""}`); },
          notify(message: string) { notices.push(message); },
          setWidget() {},
          addAutocompleteProvider() {},
        },
      };
      await handlers.get("session_start")!({}, ctx);
      assert.ok(statuses.includes(`skill-gateway-native:${NATIVE_DISCOVERY_STATUS}`));
      assert.ok(notices.includes(NATIVE_DISCOVERY_STATUS));
      assert.deepEqual(handlers.get("resources_discover")!({ cwd: root, reason: "startup" }), { skillPaths: [] });
      assert.deepEqual(handlers.get("resources_discover")!({ cwd: root, reason: "reload" }), { skillPaths: [] });
      const firstTurn = handlers.get("before_agent_start")!({ prompt }, ctx);
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(statuses.at(-1), `skill-gateway-gate:${CATALOG_LOADING_STATUS}`);
      release?.(hosted);
      await firstTurn;
      handlers.get("agent_start")!({}, ctx);
      await commands.get("skill-gate")!.handler("", ctx);
      const details = notices.at(-1) ?? "";
      assert.match(details, /hosted catalog/);
      assert.match(details, /calendar/);
      assert.doesNotMatch(details, /local-only-skill/);
      assert.equal(statuses.at(-1)?.includes(CATALOG_LOADING_STATUS), false);

      mode = "fail";
      const recoveryHandlers = new Map<string, (...args: any[]) => unknown>();
      extension({
        registerMcpServer() {},
        registerCommand() {},
        on(event: string, handler: (...args: any[]) => unknown) { recoveryHandlers.set(event, handler); },
      } as never, {
        listSkills() {
          if (mode === "fail") return Promise.reject(new Error("startup outage"));
          return Promise.resolve(hosted);
        },
      });
      await recoveryHandlers.get("session_start")!({}, ctx);
      const failedTurn = recoveryHandlers.get("before_agent_start")!({ prompt: "schedule another meeting" }, ctx);
      assert.equal(statuses.at(-1), `skill-gateway-gate:${CATALOG_LOADING_STATUS}`);
      await failedTurn;
      assert.match(statuses.at(-1) ?? "", /startup outage/);
      assert.notEqual(statuses.at(-1), `skill-gateway-gate:${CATALOG_LOADING_STATUS}`);
      mode = "ready";
      await recoveryHandlers.get("before_agent_start")!({ prompt }, ctx);
      assert.equal(statuses.at(-1), "skill-gateway-gate:SG evaluating…");
    } finally {
      if (previousRoot === undefined) delete process.env.SKILL_GATEWAY_ROOT;
      else process.env.SKILL_GATEWAY_ROOT = previousRoot;
      if (previousEvents === undefined) delete process.env.SKILL_GATEWAY_EVENTS;
      else process.env.SKILL_GATEWAY_EVENTS = previousEvents;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads hosted skill lists and rejects tool errors", () => {
    assert.deepEqual(parseSuggestions({ structuredContent: { result: [{ name: "roma", description: "Tasks" }] } }), { results: [{ name: "roma", description: "Tasks" }] });
    assert.throws(() => parseSuggestions({ isError: true }), /gateway rejected/);
    assert.throws(() => parseSuggestions({ structuredContent: { result: {} } }), /invalid suggestion/);
  });

  it("loads selected instructions through hosted MCP and preserves the request", async () => {
    const calls: unknown[] = [];
    const client = { async callTool(args: unknown) { calls.push(args); return { structuredContent: { result: "HOSTED ROMA INSTRUCTIONS" } }; } };
    const result = await resolveHostedSelection(client as never, "roma", "Please use \\roma today", { name: "roma", start: 11, end: 16 });
    assert.deepEqual(calls, [{ name: "load_skill", arguments: { skill_id: "roma" } }]);
    assert.match(result, /HOSTED ROMA INSTRUCTIONS/);
    assert.match(result, /Please use  today/);
    await assert.rejects(resolveHostedSelection({ async callTool() { return { isError: true }; } } as never, "roma", "\\roma", { name: "roma", start: 0, end: 5 }), /could not load/);
  });

  it("adds one space after a selected skill and preserves existing suffix text", () => {
    const selected = applyBackslashCompletion(["\\arc"], 0, 4, { value: "\\archify" }, "\\arc");
    assert.deepEqual(selected, { lines: ["\\archify "], cursorLine: 0, cursorCol: 9 });

    const existingSpace = applyBackslashCompletion(["\\arc more"], 0, 4, { value: "\\archify" }, "\\arc");
    assert.deepEqual(existingSpace, { lines: ["\\archify more"], cursorLine: 0, cursorCol: 9 });

    const adjacentSuffix = applyBackslashCompletion(["\\arcmore"], 0, 4, { value: "\\archify" }, "\\arc");
    assert.deepEqual(adjacentSuffix, { lines: ["\\archify more"], cursorLine: 0, cursorCol: 9 });

    const inline = applyBackslashCompletion(["Keep this \\arc after"], 0, 14, { value: "\\archify" }, "\\arc");
    assert.deepEqual(inline, { lines: ["Keep this \\archify after"], cursorLine: 0, cursorCol: 19 });
  });

  it("keeps the autocomplete panel at a fixed item count", () => {
    const oneMatch = fixedHeightAutocompleteItems([{ value: "\\kw:confidence", label: "kw:confidence" }]);
    const noMatches = fixedHeightAutocompleteItems([]);
    assert.equal(oneMatch.length, 20);
    assert.equal(noMatches.length, 20);
    assert.equal(oneMatch[0]?.label, "kw:confidence");
    assert.equal(noMatches[0]?.label, "No matching skills");
    assert.ok(oneMatch.slice(1).every(({ value }) => value.startsWith("__skill_gateway_padding__")));
  });

  it("records per-injected-skill relevance separately from verified agent reads", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pi-feedback-widget-"));
    const keys = ["SKILL_GATEWAY_EVENTS", "SKILL_GATEWAY_LOG", "SKILL_GATEWAY_FEEDBACK"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const prompt = "A local test prompt";
    const eventsPath = join(directory, "events.jsonl");
    const queriesPath = join(directory, "queries.jsonl");
    const feedbackPath = join(directory, "feedback.jsonl");
    const gate = {
      event_type: "gate_decision", user_id: "user-a", session_id: "session-a", turn_id: "turn-a",
      prompt_sha256: promptDigest(prompt), candidate_names: ["calendar", "invoice-review"], injected_skill_names: ["calendar", "invoice-review"],
      gate_status: "pass", probability: 0.8, threshold: 0.5, timestamp: "2026-10-14T18:00:00.000Z",
    };
    const load = { event_type: "skill_load", user_id: "user-a", session_id: "session-a", turn_id: "turn-a", skill_name: "calendar", timestamp: "2026-10-14T18:00:03.000Z" };
    writeFileSync(eventsPath, `${JSON.stringify(gate)}\n`);
    writeFileSync(queriesPath, `${JSON.stringify({ user_id: "user-a", session_id: "session-a", turn_id: "turn-a", query: prompt })}\n`);
    process.env.SKILL_GATEWAY_EVENTS = eventsPath;
    process.env.SKILL_GATEWAY_LOG = queriesPath;
    process.env.SKILL_GATEWAY_FEEDBACK = feedbackPath;
    try {
      const handlers = new Map<string, (...args: any[]) => unknown>();
      const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
      const widgets: ((tui: unknown, theme: unknown) => any)[] = [];
      const placements: string[] = [];
      extension({
        registerMcpServer() {},
        registerCommand(name: string, command: { handler: (args: string, ctx: any) => Promise<void> }) { commands.set(name, command); },
        on(event: string, handler: (...args: any[]) => unknown) { handlers.set(event, handler); },
      } as never, { async listSkills() { return [{ name: "calendar", description: "Calendar skill" }]; } });
      const selectionAnswers = ["Yes", "Relevant", "Not relevant"];
      const questions: string[] = [];
      const ctx = {
        hasUI: true,
        mode: "tui",
        sessionManager: { getSessionId: () => "session-a" },
        ui: {
          setStatus() {},
          notify() {},
          async select(question: string) { questions.push(question); return selectionAnswers.shift(); },
          async input() { return undefined; },
          setWidget(_key: string, content: unknown, options?: { placement?: string }) {
            if (typeof content === "function") {
              widgets.push(content as (tui: unknown, theme: unknown) => any);
              placements.push(options?.placement ?? "aboveEditor");
            }
          },
        },
      };
      await handlers.get("before_agent_start")!({ prompt }, ctx);
      handlers.get("agent_start")!({}, ctx);
      assert.equal(widgets.length, 1, "feedback should appear as the agent starts, not only at turn end");
      assert.equal(placements.at(-1), "aboveEditor");
      const earlyWidget = widgets.at(-1)!( {}, {} );
      assert.match(earlyWidget.render(240)[0]!, /agent read: pending/);

      writeFileSync(eventsPath, `${JSON.stringify(gate)}\n${JSON.stringify(load)}\n`);
      await handlers.get("tool_execution_end")!({ toolName: "skill_gateway__skills_read_skill", args: { name: "calendar" } }, ctx);
      const updatedWidget = widgets.at(-1)!( {}, {} );
      assert.match(updatedWidget.render(240)[0]!, /agent read: calendar \(proxy; so far\)/);

      handlers.get("turn_end")!({}, ctx);
      const component = widgets.at(-1)!( {}, {} );
      assert.match(component.render(120)[0]!, /\[Rate injected skills\]/);
      assert.match(component.render(120)[0]!, /Should inject any: not labeled/);
      await commands.get("skill-feedback")!.handler("", ctx);
      assert.match(questions[0]!, /Should any skills have been injected/);
      assert.match(questions[1]!, /Was calendar relevant/);
      const stored = JSON.parse(readFileSync(feedbackPath, "utf8").trim());
      assert.equal(stored.schema_version, 5);
      assert.equal(stored.injection_decision, "yes");
      assert.deepEqual(stored.user_skill_feedback, [
        { skill_name: "calendar", relevance: "relevant" },
        { skill_name: "invoice-review", relevance: "not_relevant" },
      ]);
      assert.equal(stored.legacy_shortlist_rating, null);
      assert.equal(stored.legacy_skill_need, null);
      assert.equal(stored.user_id, "user-a");
      assert.equal(stored.session_id, "session-a");
      assert.equal(stored.turn_id, "turn-a");
    } finally {
      rmSync(directory, { recursive: true, force: true });
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("collects an overall injection decision even when no skills were injected", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pi-feedback-no-injection-"));
    const keys = ["SKILL_GATEWAY_EVENTS", "SKILL_GATEWAY_LOG", "SKILL_GATEWAY_FEEDBACK"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const prompt = "No skill should be needed";
    const eventsPath = join(directory, "events.jsonl");
    const queriesPath = join(directory, "queries.jsonl");
    const feedbackPath = join(directory, "feedback.jsonl");
    const gate = {
      event_type: "gate_decision", user_id: "user-a", session_id: "session-zero", turn_id: "turn-zero",
      prompt_sha256: promptDigest(prompt), candidate_names: [], injected_skill_names: [], gate_status: "no_candidates",
      probability: 0, threshold: 0.5, timestamp: "2026-10-14T18:00:00.000Z",
    };
    writeFileSync(eventsPath, `${JSON.stringify(gate)}\n`);
    writeFileSync(queriesPath, `${JSON.stringify({ user_id: "user-a", session_id: "session-zero", turn_id: "turn-zero", query: prompt })}\n`);
    process.env.SKILL_GATEWAY_EVENTS = eventsPath;
    process.env.SKILL_GATEWAY_LOG = queriesPath;
    process.env.SKILL_GATEWAY_FEEDBACK = feedbackPath;
    try {
      const handlers = new Map<string, (...args: any[]) => unknown>();
      const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
      const widgets: ((tui: unknown, theme: unknown) => any)[] = [];
      extension({
        registerMcpServer() {},
        registerCommand(name: string, command: { handler: (args: string, ctx: any) => Promise<void> }) { commands.set(name, command); },
        on(event: string, handler: (...args: any[]) => unknown) { handlers.set(event, handler); },
      } as never, { async listSkills() { return [{ name: "calendar", description: "Calendar skill" }]; } });
      const ctx = {
        hasUI: true,
        mode: "tui",
        sessionManager: { getSessionId: () => "session-zero" },
        ui: {
          setStatus() {},
          notify() {},
          async select() { return "No"; },
          async input() { return undefined; },
          setWidget(_key: string, content: unknown) {
            if (typeof content === "function") widgets.push(content as (tui: unknown, theme: unknown) => any);
          },
        },
      };
      await handlers.get("before_agent_start")!({ prompt }, ctx);
      handlers.get("agent_start")!({}, ctx);
      assert.equal(widgets.length, 1, "the injection question must remain available on turns with no injected skills");
      assert.match(widgets[0]!({}, {}).render(160)[0]!, /injected: none/);
      await commands.get("skill-feedback")!.handler("", ctx);
      const stored = JSON.parse(readFileSync(feedbackPath, "utf8").trim());
      assert.equal(stored.injection_decision, "no");
      assert.deepEqual(stored.user_skill_feedback, []);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

});
