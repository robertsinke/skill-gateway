import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { JevSuggestion } from "./jev-skill-suggestion.ts";
import { readCredentials, suggestSkills, type Credentials } from "./skills-mcp.ts";
import { rank } from "./rank.ts";
import { relevanceText } from "./relevance-text.ts";
import { explicitSkillPrompt } from "./explicit-skill-prompt.ts";
import { DEFAULT_ROOT, GATEWAY_LIBRARY, loadMerged } from "./search.ts";
import { appendUsageEvent, promptDigest } from "./usage-events.ts";

/**
 * One provider-neutral skill selection for one user message.
 *
 * BB owns the decision and calls this through the plugin. The returned context
 * is one ignorable relevance tag, or empty when lookup fails. The host keeps
 * its skill roster. Inhouse MCP selects first; local BM25 handles failures.
 */
export type SelectRequest = {
  prompt: string;
  /** Working directory the skill body may reference as ${CLAUDE_PROJECT_DIR}. */
  cwd?: string;
  /** Library root; defaults to the gateway's standard roots. */
  root?: string;
  /** Older callers send names already shown. The tag does not change. */
  loaded?: string[];
  /** Host that asked, recorded in the gate ledger. */
  platform?: string;
  /** Host session identity, recorded in the gate ledger. */
  sessionId?: string;
  /** Thread the host showed this turn in, recorded so the dashboard can find it again. */
  threadId?: string;
  /** Explicit roster; defaults to the library. Paths must be readable by this process. */
  roster?: RosterSkill[];
};

export type RosterSkill = {
  name: string;
  description?: string;
  filePath: string;
  disableModelInvocation?: boolean;
};

export type SelectResult = {
  name: string | null;
  context: string;
  reason: string;
  inline: boolean;
  latency_ms: number;
  /** Candidates considered, so a host can report a gate decision without rescanning. */
  candidates: string[];
  requests: JevSuggestion["requests"];
};

export type SelectDependencies = {
  credentials?: Credentials | null;
  fetcher?: typeof fetch;
  /** Tests and embedding hosts disable the ledger row; the default records it. */
  record?: boolean;
  /** Roster provider, replacing the on-disk library when a host resolves skills itself. */
  roster?: RosterSkill[];
};

/**
 * Skills a tag may name. An explicit root is an operator override.
 * Otherwise only the manager library is loaded. The private gateway library
 * can be passed in and is not scanned; search still merges both roots.
 * Skills the host already listed are added after the library, so a host copy wins a shared name.
 */
export function suggestionRoster(input: {
  root?: string;
  managerRoot?: string;
  gatewayRoot?: string;
  native?: readonly RosterSkill[];
} = {}): RosterSkill[] {
  const manager = input.managerRoot ?? DEFAULT_ROOT;
  const root = input.root ?? manager;
  void input.gatewayRoot;
  const library = loadMerged([root]).map(({ document }) => ({
    name: document.name,
    description: document.originalDescription ?? document.description,
    filePath: join(document.path, "SKILL.md"),
  }));
  const native = input.native ?? [];
  return [...new Map([...library, ...native].map((skill) => [skill.name, skill])).values()];
}

export function libraryRoster(root?: string): RosterSkill[] {
  return suggestionRoster(root ? { root } : { managerRoot: DEFAULT_ROOT, gatewayRoot: GATEWAY_LIBRARY });
}

export async function selectSkill(
  request: SelectRequest,
  dependencies: SelectDependencies = {},
): Promise<SelectResult> {
  const started = Date.now();
  const roster = (request.roster ?? dependencies.roster ?? libraryRoster(request.root)).filter((skill) => !skill.disableModelInvocation);
  const candidates = roster.map((skill) => skill.name);
  let names: string[] = [];
  let reason = "explicit skill mention";
  if (!explicitSkillPrompt(request.prompt)) {
    try {
      const credentials = dependencies.credentials === undefined ? readCredentials() : dependencies.credentials;
      if (!credentials) throw new Error("missing credentials");
      names = await suggestSkills(request.prompt, credentials, dependencies.fetcher);
      const disabled = new Set((request.roster ?? dependencies.roster ?? []).filter((skill) => skill.disableModelInvocation).map((skill) => skill.name));
      names = names.filter((name) => !disabled.has(name));
      reason = "Inhouse skills MCP";
    } catch {
      names = rank(request.prompt, roster.map((skill) => ({ name: skill.name, description: skill.description ?? "", path: skill.filePath })), 3).map((hit) => hit.document.name);
      reason = "local BM25 fallback";
    }
  }
  const name = names[0] ?? null;
  if (names.length > 1) reason += `; other suggestions: ${names.slice(1).join(", ")}`;
  const result: SelectResult = { name, context: name ? relevanceText(name, reason) : "", reason, inline: false, latency_ms: Date.now() - started, candidates, requests: [] };
  if (dependencies.record !== false) {
    try {
      appendUsageEvent({ event_type: "gate_decision", platform: request.platform ?? "unknown", session_id: request.sessionId ?? null, thread_id: request.threadId ?? null, prompt_sha256: promptDigest(request.prompt), candidate_names: candidates, gate_status: name ? "pass" : candidates.length ? "reject" : "no_candidates", runtime_policy: reason.startsWith("local") ? "bm25" : "skills-mcp", injected_skill_names: name ? [name] : [], injection_kind: name ? "advisory_tag" : "none", latency_ms: result.latency_ms, reason });
    } catch { /* Selection must survive telemetry failure. */ }
  }
  return result;
}

export async function selectFromStdin(
  input: string,
  dependencies: SelectDependencies = {},
): Promise<SelectResult> {
  const parsed: unknown = JSON.parse(input || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("expected a JSON object");
  const request = parsed as Record<string, unknown>;
  if (typeof request.prompt !== "string" || !request.prompt.trim()) throw new Error("prompt is required");
  return selectSkill(
    {
      prompt: request.prompt,
      ...(typeof request.cwd === "string" ? { cwd: request.cwd } : {}),
      ...(typeof request.root === "string" ? { root: request.root } : {}),
      ...(isStringArray(request.loaded) ? { loaded: request.loaded } : {}),
      ...(typeof request.platform === "string" ? { platform: request.platform } : {}),
      ...(typeof request.sessionId === "string" ? { sessionId: request.sessionId } : {}),
      ...(typeof request.threadId === "string" ? { threadId: request.threadId } : {}),
      ...(isRoster(request.roster) ? { roster: request.roster } : {}),
    },
    dependencies,
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isRoster(value: unknown): value is RosterSkill[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        !!entry &&
        typeof entry === "object" &&
        typeof (entry as RosterSkill).name === "string" &&
        typeof (entry as RosterSkill).filePath === "string",
    )
  );
}

async function main(): Promise<void> {
  try {
    const result = await selectFromStdin(readFileSync(0, "utf8"));
    console.log(JSON.stringify(result));
  } catch (error) {
    console.log(JSON.stringify({ name: null, context: "", reason: `error: ${errorMessage(error)}`, inline: false, latency_ms: 0, candidates: [], requests: [] }));
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

if (/^select\.(ts|js)$/.test(process.argv[1]?.split("/").pop() ?? "")) {
  void main();
}
