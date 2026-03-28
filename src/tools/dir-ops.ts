import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { formatSize } from "../utils.js";

export function registerDirOpsTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_mkdir",
    "Create a remote directory",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote directory path to create"),
      recursive: z.boolean().optional().describe("Create parent directories if needed (default: false)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.mkdir(params.path, params.recursive ?? false);
        return { content: [{ type: "text", text: `Created directory: ${params.path}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Mkdir failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_rmdir",
    "Remove a remote directory",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote directory path to remove"),
      recursive: z.boolean().optional().describe("Remove directory and all contents (default: false)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.rmdir(params.path, params.recursive ?? false);
        return { content: [{ type: "text", text: `Removed directory: ${params.path}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Rmdir failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_dir_size",
    "Calculate the total size of a remote directory recursively",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote directory path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const { totalSize, fileCount, dirCount } = await calcDirSize(client, params.path);
        return {
          content: [{
            type: "text",
            text: `Directory: ${params.path}\nTotal size: ${formatSize(totalSize)} (${totalSize} bytes)\nFiles: ${fileCount}\nDirectories: ${dirCount}`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}

async function calcDirSize(
  client: any,
  dirPath: string
): Promise<{ totalSize: number; fileCount: number; dirCount: number }> {
  let totalSize = 0;
  let fileCount = 0;
  let dirCount = 0;

  const entries = await client.list(dirPath);
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    const fullPath = dirPath.endsWith("/")
      ? `${dirPath}${entry.name}`
      : `${dirPath}/${entry.name}`;

    if (entry.type === "directory") {
      dirCount++;
      const sub = await calcDirSize(client, fullPath);
      totalSize += sub.totalSize;
      fileCount += sub.fileCount;
      dirCount += sub.dirCount;
    } else {
      fileCount++;
      totalSize += entry.size;
    }
  }

  return { totalSize, fileCount, dirCount };
}
