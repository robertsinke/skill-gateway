import { createServer, type ServerResponse } from "node:http";
import { basename } from "node:path";

export const HOST = "127.0.0.1";
export const PORT = 8741;
export const MANAGEMENT_URL = "https://skills.inhouse.works";

const retired = {
  error: "dashboard_retired",
  message: `The Skill Gateway dashboard is retired. Manage skills at ${MANAGEMENT_URL}.`,
};

function send(response: ServerResponse, status: number, body: string, contentType: string): void {
  const payload = Buffer.from(body);
  response.writeHead(status, { "content-type": contentType, "content-length": payload.length });
  response.end(payload);
}

// This process served only the local dashboard. Selection is select.js.
// Hosted MCP is http-mcp.js and https://skills.inhouse.works/mcp.
// Nothing here reads or writes a skill library.
export function start(host = HOST, port = PORT) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://${host}`);
    if (request.method === "GET" && url.pathname === "/") {
      send(response, 200, `${retired.message}\n`, "text/plain; charset=utf-8");
      return;
    }
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/assets/")) {
      send(response, 410, JSON.stringify(retired), "application/json");
      return;
    }
    send(response, 404, "not found", "text/plain; charset=utf-8");
  });
  return new Promise<ReturnType<typeof createServer>>((resolveReady) => {
    server.listen(port, host, () => resolveReady(server));
  });
}

if (basename(process.argv[1] ?? "") === "serve.ts" || basename(process.argv[1] ?? "") === "serve.js") {
  const server = await start();
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : PORT;
  console.log(`skill gateway dashboard retired; manage skills at ${MANAGEMENT_URL} (listener http://${HOST}:${port})`);
}
