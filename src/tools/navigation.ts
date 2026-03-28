import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { formatSize } from "../utils.js";

export function registerNavigationTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_pwd",
    "Print the current working directory on the remote server",
    {
      connection: z.string().describe("Connection name"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const cwd = await client.pwd();
        manager.updateCwd(params.connection, cwd);
        return { content: [{ type: "text", text: cwd }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_cd",
    "Change the remote working directory",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote directory path"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.cd(params.path);
        const cwd = await client.pwd();
        manager.updateCwd(params.connection, cwd);
        return { content: [{ type: "text", text: `Changed directory to: ${cwd}` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_list",
    "List directory contents with details (permissions, size, date, type)",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().optional().describe("Remote directory path (defaults to cwd)"),
      showHidden: z.boolean().optional().describe("Show hidden files (starting with .)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        let entries = await client.list(params.path);

        if (!params.showHidden) {
          entries = entries.filter((e) => !e.name.startsWith("."));
        }

        if (entries.length === 0) {
          return { content: [{ type: "text", text: "Directory is empty." }] };
        }

        const lines = entries.map((e) => {
          const typeChar = e.type === "directory" ? "d" : e.type === "symlink" ? "l" : "-";
          const perms = e.permissions || "---";
          const size = e.type === "directory" ? "<DIR>" : formatSize(e.size);
          const date = e.modifiedDate || "";
          return `${typeChar}${perms}  ${size.padStart(10)}  ${date.padEnd(20)}  ${e.name}`;
        });

        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_tree",
    "Recursively list directory tree structure with depth limit",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().optional().describe("Root path (defaults to cwd)"),
      maxDepth: z.number().optional().describe("Maximum depth (default: 3)"),
      showFiles: z.boolean().optional().describe("Include files in tree (default: true)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const maxDepth = params.maxDepth ?? 3;
        const showFiles = params.showFiles ?? true;
        const basePath = params.path || await client.pwd();

        const lines: string[] = [basePath];
        await buildTree(client, basePath, "", maxDepth, showFiles, lines, 0);

        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}

async function buildTree(
  client: any,
  dirPath: string,
  prefix: string,
  maxDepth: number,
  showFiles: boolean,
  lines: string[],
  depth: number
): Promise<void> {
  if (depth >= maxDepth) return;

  let entries;
  try {
    entries = await client.list(dirPath);
  } catch {
    return;
  }

  entries = entries.filter((e: any) => !e.name.startsWith("."));
  if (!showFiles) {
    entries = entries.filter((e: any) => e.type === "directory");
  }

  entries.sort((a: any, b: any) => {
    if (a.type === "directory" && b.type !== "directory") return -1;
    if (a.type !== "directory" && b.type === "directory") return 1;
    return a.name.localeCompare(b.name);
  });

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const isLast = i === entries.length - 1;
    const connector = isLast ? "└── " : "├── ";
    const childPrefix = isLast ? "    " : "│   ";

    const icon = entry.type === "directory" ? "📁 " : "";
    lines.push(`${prefix}${connector}${icon}${entry.name}`);

    if (entry.type === "directory") {
      const childPath = dirPath.endsWith("/")
        ? `${dirPath}${entry.name}`
        : `${dirPath}/${entry.name}`;
      await buildTree(client, childPath, `${prefix}${childPrefix}`, maxDepth, showFiles, lines, depth + 1);
    }
  }
}
