import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { TransferMode } from "../types.js";
import { formatSize } from "../utils.js";

export function registerFileOpsTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_upload",
    "Upload a local file to the remote server",
    {
      connection: z.string().describe("Connection name"),
      localPath: z.string().describe("Local file path"),
      remotePath: z.string().describe("Remote destination path"),
      mode: z.enum(["binary", "ascii", "auto"]).optional().describe("Transfer mode (default: auto)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.upload(params.localPath, params.remotePath, (params.mode || "auto") as TransferMode);
        return { content: [{ type: "text", text: `Uploaded: ${params.localPath} -> ${params.remotePath}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Upload failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_download",
    "Download a remote file to a local path",
    {
      connection: z.string().describe("Connection name"),
      remotePath: z.string().describe("Remote file path"),
      localPath: z.string().describe("Local destination path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.download(params.remotePath, params.localPath);
        return { content: [{ type: "text", text: `Downloaded: ${params.remotePath} -> ${params.localPath}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Download failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_delete",
    "Delete a remote file",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file path to delete"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.delete(params.path);
        return { content: [{ type: "text", text: `Deleted: ${params.path}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Delete failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_rename",
    "Rename a remote file or directory",
    {
      connection: z.string().describe("Connection name"),
      oldPath: z.string().describe("Current remote path"),
      newPath: z.string().describe("New remote path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.rename(params.oldPath, params.newPath);
        return { content: [{ type: "text", text: `Renamed: ${params.oldPath} -> ${params.newPath}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Rename failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_move",
    "Move a remote file to a new location",
    {
      connection: z.string().describe("Connection name"),
      sourcePath: z.string().describe("Current remote path"),
      destPath: z.string().describe("Destination remote path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.rename(params.sourcePath, params.destPath);
        return { content: [{ type: "text", text: `Moved: ${params.sourcePath} -> ${params.destPath}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Move failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_copy",
    "Copy a remote file (downloads then re-uploads to new location)",
    {
      connection: z.string().describe("Connection name"),
      sourcePath: z.string().describe("Source remote path"),
      destPath: z.string().describe("Destination remote path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const content = await client.readFile(params.sourcePath);
        await client.writeFile(params.destPath, content);
        return { content: [{ type: "text", text: `Copied: ${params.sourcePath} -> ${params.destPath}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Copy failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_read",
    "Read the contents of a remote text file",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file path"),
      maxSize: z.number().optional().describe("Maximum file size in bytes to read (default: 1MB)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const maxSize = params.maxSize || 1024 * 1024;

        // Check size first
        const stat = await client.stat(params.path);
        if (stat.size > maxSize) {
          return {
            content: [{
              type: "text",
              text: `File too large: ${formatSize(stat.size)} (max: ${formatSize(maxSize)}). Use ftp_download instead.`,
            }],
            isError: true,
          };
        }

        const content = await client.readFile(params.path);
        return { content: [{ type: "text", text: content }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Read failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_write",
    "Write content directly to a remote file",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file path"),
      content: z.string().describe("Content to write"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.writeFile(params.path, params.content);
        return { content: [{ type: "text", text: `Written ${params.content.length} bytes to ${params.path}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Write failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_append",
    "Append content to an existing remote file",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file path"),
      content: z.string().describe("Content to append"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.appendFile(params.path, params.content);
        return { content: [{ type: "text", text: `Appended ${params.content.length} bytes to ${params.path}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Append failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_stat",
    "Get file or directory info (size, modified date, permissions, type)",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const stat = await client.stat(params.path);
        const lines = [
          `Name: ${stat.name}`,
          `Type: ${stat.type}`,
          `Size: ${formatSize(stat.size)} (${stat.size} bytes)`,
          `Modified: ${stat.modifiedDate}`,
          stat.permissions ? `Permissions: ${stat.permissions}` : null,
          stat.owner ? `Owner: ${stat.owner}` : null,
          stat.group ? `Group: ${stat.group}` : null,
        ].filter(Boolean);
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Stat failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_exists",
    "Check if a remote path exists",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote path to check"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const exists = await client.exists(params.path);
        return { content: [{ type: "text", text: exists ? `Exists: ${params.path}` : `Not found: ${params.path}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}
