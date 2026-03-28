import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

// MCP uses stdout for JSON-RPC — redirect any library stdout pollution to stderr
const origWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk: any, ...args: any[]) => {
  // Allow only JSON (MCP messages start with '{')
  const str = typeof chunk === "string" ? chunk : chunk.toString();
  if (str.trimStart().startsWith("{") || str.trimStart().startsWith("[")) {
    return (origWrite as any)(chunk, ...args);
  }
  return (process.stderr.write as any)(chunk, ...args);
};

async function main() {
  const { server, manager } = createServer();
  const transport = new StdioServerTransport();

  // Graceful shutdown
  const cleanup = async () => {
    await manager.disconnectAll();
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
