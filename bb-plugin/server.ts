// bb-plugin-skill-gateway — the skill-selection decision lives in BB.
//
// A host adapter posts one user message here and keeps its skill roster.
// This plugin runs the Skill Gateway entrypoint and returns its context
// unchanged. That context is one ignorable relevance tag, or empty when
// lookup fails. Skill management is https://skills.inhouse.works.
// The dashboard panel, its file routes, and the local data server are retired.
// This entry does not start or stop that process.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readCredentials } from "./skills-mcp";
import { createSkillMentionProvider, type GatewayToolCall } from "./skill-mention";
import { z } from "zod";

const MAX_PROMPT_CHARS = 32_000;
const SELECT_TIMEOUT_MS = 10_000;
const HOSTED_SKILLS_MCP = "https://skills.inhouse.works/mcp";

const requestSchema = z.object({
  prompt: z.string().min(1).max(MAX_PROMPT_CHARS),
  sessionId: z.string().min(1).max(200),
  /** The BB thread this turn belongs to, so a later view can find that thread's decisions. */
  threadId: z.string().min(1).max(200).optional(),
  cwd: z.string().max(4096).optional(),
  root: z.string().max(4096).optional(),
});

const answerSchema = z.object({
  name: z.string().nullable(),
  context: z.string(),
  reason: z.string(),
  inline: z.boolean(),
  latency_ms: z.number(),
  candidates: z.array(z.string()),
});

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    gatewayEntry: {
      type: "string",
      label: "Skill Gateway select entrypoint",
      description: "select.js from the Skill Gateway build. Must exist on the BB server machine.",
      default: join(homedir(), ".local", "share", "skill-gateway", "dist", "select.js"),
    },
    libraryRoot: {
      type: "string",
      label: "Skill library root",
      description: "Directory whose children each contain SKILL.md. Empty uses the gateway's standard roots. Selection reads this; it does not create it.",
      default: "",
    },
    nodeBinary: { type: "string", label: "Node binary", default: "node" },
  });

  type Answer = z.infer<typeof answerSchema>;

  const callGatewayTool: GatewayToolCall = async (name, args) => {
    const credentials = readCredentials();
    const client = new Client({ name: "skill-gateway-bb-mentions", version: "0.1.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(HOSTED_SKILLS_MCP), { requestInit: { headers: { authorization: `Bearer ${credentials.bearer}`, "cf-access-client-id": credentials.id, "cf-access-client-secret": credentials.secret } } }));
      const result: unknown = await client.callTool({ name, arguments: args }, undefined, { timeout: 10_000 });
      const record = result && typeof result === "object" ? result as Record<string, unknown> : {};
      const content = Array.isArray(record.content) ? record.content.flatMap((item: unknown) =>
        item && typeof item === "object" && "type" in item && item.type === "text" && "text" in item && typeof item.text === "string"
          ? [{ type: "text", text: item.text }]
          : [],
      ) : [];
      return {
        isError: record.isError === true,
        content,
        structuredContent: record.structuredContent,
      };
    } finally {
      await client.close().catch(() => {});
    }
  };

  bb.ui.registerMentionProvider(createSkillMentionProvider(callGatewayTool));

  async function select(
    request: z.infer<typeof requestSchema>,
  ): Promise<{ ok: true; answer: Answer } | { ok: false; message: string }> {
    const { gatewayEntry, libraryRoot, nodeBinary } = await settings.get();
    const payload = JSON.stringify({
      prompt: request.prompt,
      platform: "bb",
      sessionId: request.sessionId,
      ...(request.threadId ? { threadId: request.threadId } : {}),
      ...(request.cwd ? { cwd: request.cwd } : {}),
      ...((request.root ?? libraryRoot) ? { root: request.root ?? libraryRoot } : {}),
    });
    try {
      const stdout = await run(nodeBinary, [gatewayEntry], payload);
      const parsed = answerSchema.safeParse(JSON.parse(stdout));
      if (!parsed.success) return { ok: false, message: "select entrypoint returned an unexpected shape" };
      return { ok: true, answer: parsed.data };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "select failed" };
    }
  }

  function run(command: string, args: string[], input: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        command,
        args,
        { timeout: SELECT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, cwd: homedir() },
        (error, stdout, stderr) => {
          if (error) reject(new Error(stderr.trim() || error.message));
          else resolve(stdout.trim());
        },
      );
      child.stdin?.end(input);
    });
  }

  // One message in, the entrypoint's context out. The host keeps its roster.
  bb.http.route(
    "POST",
    "/select",
    async (context) => {
      const body = await context.req.json().catch(() => null);
      const request = requestSchema.safeParse(body);
      if (!request.success) {
        return context.json({ ok: false, error: "invalid_request", issues: request.error.issues }, 422);
      }
      const result = await select(request.data);
      if (!result.ok) return context.json({ ok: false, error: "select_failed", message: result.message }, 502);
      return context.json({ ok: true, ...result.answer });
    },
    { auth: "token" },
  );

  bb.http.route(
    "GET",
    "/status",
    async (context) => {
      const { gatewayEntry, libraryRoot } = await settings.get();
      return context.json({ ok: true, gatewayEntry, libraryRoot: libraryRoot || null, management: HOSTED_SKILLS_MCP });
    },
    { auth: "token" },
  );

  bb.cli.register({
    name: "skill-gateway",
    summary: "Skill gateway selection: status and one-off select",
    commands: [
      { name: "status", summary: "Show the configured select entrypoint and library root", usage: "bb skill-gateway status [--json]" },
      {
        name: "select",
        summary: "Select one skill for a prompt (JSON on stdin)",
        usage: 'bb skill-gateway select [--json] \'{"prompt":"…","sessionId":"…"}\'',
      },
    ],
    async run(argv, context) {
      const json = argv.includes("--json");
      const [command, ...rest] = argv.filter((arg) => arg !== "--json");
      const { gatewayEntry, libraryRoot } = await settings.get();
      if (command === undefined || command === "help" || command === "--help") {
        return {
          exitCode: 0,
          stdout: [
            "Usage:",
            "  bb skill-gateway status [--json]",
            '  bb skill-gateway select [--json] \'{"prompt":"…","sessionId":"…"}\'',
            "Manage skills at https://skills.inhouse.works",
          ].join("\n"),
        };
      }
      if (command === "status") {
        const value = { gatewayEntry, libraryRoot: libraryRoot || null, management: "https://skills.inhouse.works" };
        return {
          exitCode: 0,
          stdout: json ? JSON.stringify(value) : `entrypoint: ${value.gatewayEntry}\nlibrary: ${value.libraryRoot ?? "(gateway default)"}\nmanage: ${value.management}`,
        };
      }
      if (command === "select") {
        const payload = rest.length > 0 ? rest.join(" ") : await readStdin();
        const request = requestSchema.safeParse(parseJson(payload));
        if (!request.success) return { exitCode: 2, stderr: "expected {\"prompt\":string,\"sessionId\":string}" };
        const result = await select(request.data);
        if (!result.ok) return { exitCode: 1, stderr: result.message };
        return {
          exitCode: 0,
          stdout: json
            ? JSON.stringify(result.answer)
            : `${result.answer.name ?? "(none)"} — ${result.answer.reason} (${result.answer.latency_ms}ms; session ${context.threadId ?? "n/a"})`,
        };
      }
      return { exitCode: 1, stderr: "unknown command; run `bb skill-gateway status`" };
    },
  });
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
