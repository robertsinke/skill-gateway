import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectSkill, selectFromStdin, suggestionRoster, libraryRoster } from "../src/select.ts";
import { loadMerged } from "../src/search.ts";
import { parseCredentials } from "../src/skills-mcp.ts";

const credentials = { bearer: "fixture", id: "id", secret: "secret" };
const roster = [{ name: "test-helper", description: "fix flaky tests", filePath: "/test/SKILL.md" }];
function server(names: string[]): typeof fetch {
  return async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (request.method === "initialize") return Response.json({ jsonrpc: "2.0", id: 1, result: {} }, { headers: { "mcp-session-id": "session" } });
    assert.equal(request.params.name, "suggest_skills");
    assert.deepEqual(request.params.arguments, { task: "fix flaky tests", k: 3 });
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer fixture");
    assert.equal(headers.get("cf-access-client-id"), "id");
    assert.equal(headers.get("cf-access-client-secret"), "secret");
    assert.equal(headers.get("mcp-session-id"), "session");
    return Response.json({ jsonrpc: "2.0", id: 1, result: { structuredContent: { suggestions: names.map((name) => ({ name })) } } });
  };
}
test("MCP selects the first suggestion and reports the others", async () => {
  const result = await selectSkill({ prompt: "fix flaky tests", roster }, { credentials, fetcher: server(["test-helper", "other"]), record: false });
  assert.equal(result.name, "test-helper");
  assert.match(result.context, /test-helper/);
  assert.match(result.reason, /other/);
});
test("credential formats match the hook", () => {
  for (const access of ["CF-Access-Client-Id: id\nCF-Access-Client-Secret: secret", "CF_ACCESS_CLIENT_ID=id\nCF_ACCESS_CLIENT_SECRET=secret", "id\nsecret"]) assert.deepEqual(parseCredentials("fixture\n", access), credentials);
  assert.throws(() => parseCredentials("", "id\nsecret"));
});
test("missing credentials, HTTP errors, timeouts and malformed replies use local BM25", async () => {
  const failures: (typeof fetch)[] = [async () => new Response("no", { status: 403 }), async () => { throw new Error("timeout"); }, async () => Response.json({ invalid: true })];
  for (const fetcher of failures) {
    const result = await selectSkill({ prompt: "fix flaky tests", roster }, { credentials, fetcher, record: false });
    assert.equal(result.name, "test-helper");
    assert.equal(result.reason, "local BM25 fallback");
  }
  const result = await selectSkill({ prompt: "fix flaky tests", roster }, { credentials: null, record: false });
  assert.equal(result.name, "test-helper");
});
test("empty results and explicit skill mentions remain silent", async () => {
  assert.equal((await selectSkill({ prompt: "fix flaky tests", roster }, { credentials, fetcher: server([]), record: false })).name, null);
  assert.equal((await selectSkill({ prompt: "/skill:test-helper fix", roster }, { credentials, fetcher: async () => { throw new Error("called"); }, record: false })).name, null);
});
test("disabled skills are not selected", async () => {
  const disabled = [{ ...roster[0]!, disableModelInvocation: true }];
  assert.equal((await selectSkill({ prompt: "fix flaky tests", roster: disabled }, { credentials, fetcher: server(["test-helper"]), record: false })).name, null);
  assert.equal((await selectSkill({ prompt: "fix flaky tests", roster: disabled }, { credentials: null, record: false })).name, null);
});
test("stdin validates the prompt", async () => { await assert.rejects(() => selectFromStdin("{}"), /prompt is required/); });

function writeSkill(root: string, name: string, body: string): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "SKILL.md");
  writeFileSync(filePath, `---\nname: ${name}\ndescription: ${name}\n---\n${body}\n`);
  return filePath;
}

test("default selection names only the manager library", () => {
  const manager = mkdtempSync(join(tmpdir(), "sg-manager-"));
  const gateway = mkdtempSync(join(tmpdir(), "sg-gateway-"));
  const managerFile = writeSkill(manager, "skill-a", "MANAGER_A");
  writeSkill(gateway, "skill-b", "PRIVATE_B");
  const roster = suggestionRoster({ managerRoot: manager, gatewayRoot: gateway });
  assert.deepEqual(roster.map((skill) => skill.name), ["skill-a"]);
  assert.equal(realpathSync(roster[0]!.filePath), realpathSync(managerFile));
  assert.deepEqual(
    loadMerged([gateway, manager]).map((skill) => skill.document.name),
    ["skill-a", "skill-b"],
  );
});

test("the same name in both roots uses the manager copy once", () => {
  const manager = mkdtempSync(join(tmpdir(), "sg-manager-"));
  const gateway = mkdtempSync(join(tmpdir(), "sg-gateway-"));
  const managerFile = writeSkill(manager, "shared", "MANAGER_COPY");
  writeSkill(gateway, "shared", "PRIVATE_COPY");
  const roster = suggestionRoster({ managerRoot: manager, gatewayRoot: gateway });
  assert.equal(roster.length, 1);
  assert.equal(roster[0]!.name, "shared");
  assert.equal(realpathSync(roster[0]!.filePath), realpathSync(managerFile));
});

test("an explicit root still loads that root", () => {
  const gateway = mkdtempSync(join(tmpdir(), "sg-gateway-"));
  writeSkill(gateway, "skill-b", "PRIVATE_B");
  const roster = libraryRoster(gateway);
  assert.deepEqual(roster.map((skill) => skill.name), ["skill-b"]);
});

test("the trial roster keeps the manager skill and the host skill", () => {
  const manager = mkdtempSync(join(tmpdir(), "sg-manager-"));
  const gateway = mkdtempSync(join(tmpdir(), "sg-gateway-"));
  writeSkill(manager, "skill-a", "MANAGER_A");
  writeSkill(gateway, "skill-b", "PRIVATE_B");
  const roster = suggestionRoster({
    managerRoot: manager,
    gatewayRoot: gateway,
    native: [{ name: "skill-c", description: "host skill", filePath: join(gateway, "missing", "SKILL.md") }],
  });
  assert.deepEqual(roster.map((skill) => skill.name), ["skill-a", "skill-c"]);
});
