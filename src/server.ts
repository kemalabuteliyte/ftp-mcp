import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "./connections/manager.js";
import { registerConnectionTools } from "./tools/connection.js";
import { registerSiteManagerTools } from "./tools/site-manager.js";
import { registerNavigationTools } from "./tools/navigation.js";
import { registerFileOpsTools } from "./tools/file-ops.js";
import { registerDirOpsTools } from "./tools/dir-ops.js";
import { registerTransferTools } from "./tools/transfer.js";
import { registerPermissionTools } from "./tools/permissions.js";
import { registerSearchTools } from "./tools/search.js";

export function createServer(): { server: McpServer; manager: ConnectionManager } {
  const server = new McpServer({
    name: "ftp-mcp",
    version: "1.0.0",
    capabilities: {
      tools: {},
    },
  });

  const manager = new ConnectionManager();

  // Register all tool groups
  registerConnectionTools(server, manager);
  registerSiteManagerTools(server);
  registerNavigationTools(server, manager);
  registerFileOpsTools(server, manager);
  registerDirOpsTools(server, manager);
  registerTransferTools(server, manager);
  registerPermissionTools(server, manager);
  registerSearchTools(server, manager);

  return { server, manager };
}
