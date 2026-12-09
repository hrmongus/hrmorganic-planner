import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { verifyApiKey } from "@/lib/auth/api-keys";
import { buildMcpServer } from "@/lib/mcp";

// Stateless streamable HTTP: a fresh server + transport per request, JSON responses (no SSE sessions).
export const maxDuration = 300;

async function handle(req: Request) {
  const actor = await verifyApiKey(req.headers.get("authorization"));
  if (!actor) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: send Authorization: Bearer <MCP key>" }, id: null },
      { status: 401 },
    );
  }
  const server = buildMcpServer(actor);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // JSON mode: the response is fully built once handleRequest resolves.
    void server.close();
  }
}

export const POST = handle;

export function GET() {
  return new Response("Method Not Allowed (stateless MCP: POST only)", { status: 405, headers: { Allow: "POST" } });
}
export const DELETE = GET;
