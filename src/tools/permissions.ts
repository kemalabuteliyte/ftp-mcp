import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { SftpClientWrapper } from "../connections/sftp-client.js";

export function registerPermissionTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_chmod",
    "Change file or directory permissions (e.g., 755, 644)",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file or directory path"),
      mode: z.string().describe("Permission mode in octal format (e.g., '755', '644')"),
      recursive: z.boolean().optional().describe("Apply recursively to directory contents (default: false)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);

        if (params.recursive) {
          await chmodRecursive(client, params.path, params.mode);
        } else {
          await client.chmod(params.path, params.mode);
        }

        return {
          content: [{
            type: "text",
            text: `chmod ${params.mode} ${params.recursive ? "-R " : ""}${params.path}`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `chmod failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_chown",
    "Change file ownership (SFTP only)",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file or directory path"),
      uid: z.number().describe("New owner user ID"),
      gid: z.number().describe("New owner group ID"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);

        if (client instanceof SftpClientWrapper) {
          await client.chown(params.path, params.uid, params.gid);
          return {
            content: [{
              type: "text",
              text: `chown ${params.uid}:${params.gid} ${params.path}`,
            }],
          };
        }

        // For FTP, try SITE CHOWN command
        const ftpClient = client as any;
        if (ftpClient.getRawClient) {
          const raw = ftpClient.getRawClient();
          await raw.send(`SITE CHOWN ${params.uid}:${params.gid} ${params.path}`);
          return {
            content: [{
              type: "text",
              text: `chown ${params.uid}:${params.gid} ${params.path}`,
            }],
          };
        }

        return {
          content: [{ type: "text", text: "chown is only fully supported over SFTP." }],
          isError: true,
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `chown failed: ${error.message}` }], isError: true };
      }
    }
  );
}

async function chmodRecursive(client: any, dirPath: string, mode: string): Promise<void> {
  await client.chmod(dirPath, mode);
  const entries = await client.list(dirPath);
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    const fullPath = `${dirPath}/${entry.name}`;
    if (entry.type === "directory") {
      await chmodRecursive(client, fullPath, mode);
    } else {
      await client.chmod(fullPath, mode);
    }
  }
}
