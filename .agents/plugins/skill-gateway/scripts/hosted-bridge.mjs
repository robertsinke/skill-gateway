import { createInterface } from "node:readline";
import { readHeaders } from "./hosted-headers.mjs";

const endpoint = "https://skills.inhouse.works/mcp";
const headers = { ...readHeaders(), "content-type": "application/json", accept: "application/json, text/event-stream" };
let session;
let pending = Promise.resolve();

async function forward(message) {
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error",
    headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) },
    body: JSON.stringify(message), signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Hosted MCP HTTP ${response.status}`);
  session = response.headers.get("mcp-session-id") || session;
  if (response.status === 202) return;
  const body = await response.text();
  const payloads = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n")).filter(Boolean)
    : [body];
  for (const payload of payloads) process.stdout.write(`${JSON.stringify(JSON.parse(payload))}\n`);
}

createInterface({ input: process.stdin }).on("line", (line) => {
  let message;
  try { message = JSON.parse(line); }
  catch { return; }
  pending = pending.then(() => forward(message)).catch(() => {
    if (message.id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "Hosted skills MCP request failed" } })}\n`);
    else process.stderr.write("Hosted skills MCP notification failed\n");
  });
});
