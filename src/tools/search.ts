import { z } from "zod";
import * as crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { FileEntry, CompareResult, IFtpClient } from "../types.js";
import { matchesPattern, formatSize } from "../utils.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export function registerSearchTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_find",
    "Search for files by name pattern (glob) recursively on the remote server",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().optional().describe("Starting directory (defaults to cwd)"),
      pattern: z.string().describe("Glob pattern to match file names (e.g., '*.txt', 'data_*')"),
      type: z.enum(["file", "directory", "all"]).optional().describe("Filter by type (default: all)"),
      maxResults: z.number().optional().describe("Maximum number of results (default: 100)"),
      maxDepth: z.number().optional().describe("Maximum search depth (default: 10)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const startPath = params.path || await client.pwd();
        const maxResults = params.maxResults ?? 100;
        const maxDepth = params.maxDepth ?? 10;
        const results: string[] = [];

        await findFiles(
          client,
          startPath,
          params.pattern,
          params.type || "all",
          maxResults,
          maxDepth,
          0,
          results
        );

        if (results.length === 0) {
          return { content: [{ type: "text", text: `No matches found for "${params.pattern}"` }] };
        }

        return {
          content: [{
            type: "text",
            text: `Found ${results.length} match${results.length > 1 ? "es" : ""}:\n${results.join("\n")}`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Find failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_grep",
    "Search for text content within remote files (downloads and searches each file)",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().optional().describe("Starting directory (defaults to cwd)"),
      pattern: z.string().describe("Text or regex pattern to search for within files"),
      filePattern: z.string().optional().describe("Glob pattern to filter which files to search (e.g., '*.txt')"),
      maxFiles: z.number().optional().describe("Maximum files to search (default: 50)"),
      maxDepth: z.number().optional().describe("Maximum search depth (default: 5)"),
      caseSensitive: z.boolean().optional().describe("Case-sensitive search (default: false)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const startPath = params.path || await client.pwd();
        const maxFiles = params.maxFiles ?? 50;
        const regex = new RegExp(params.pattern, params.caseSensitive ? "" : "i");

        // First find matching files
        const files: string[] = [];
        await findFiles(
          client,
          startPath,
          params.filePattern || "*",
          "file",
          maxFiles,
          params.maxDepth ?? 5,
          0,
          files
        );

        const matches: Array<{ file: string; line: number; text: string }> = [];

        for (const filePath of files) {
          try {
            const content = await client.readFile(filePath);
            const lines = content.split("\n");
            for (let i = 0; i < lines.length; i++) {
              if (regex.test(lines[i])) {
                matches.push({
                  file: filePath,
                  line: i + 1,
                  text: lines[i].trim().substring(0, 200),
                });
              }
            }
          } catch {
            // Skip files that can't be read as text
          }
        }

        if (matches.length === 0) {
          return { content: [{ type: "text", text: `No matches found for "${params.pattern}" in ${files.length} files.` }] };
        }

        const lines = matches.map((m) => `${m.file}:${m.line}: ${m.text}`);
        return {
          content: [{
            type: "text",
            text: `Found ${matches.length} match${matches.length > 1 ? "es" : ""} in ${files.length} files:\n${lines.join("\n")}`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Grep failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_compare",
    "Compare local and remote directories to find differences",
    {
      connection: z.string().describe("Connection name"),
      localPath: z.string().describe("Local directory path"),
      remotePath: z.string().describe("Remote directory path"),
      recursive: z.boolean().optional().describe("Compare recursively (default: true)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const recursive = params.recursive ?? true;
        const result: CompareResult = {
          localOnly: [],
          remoteOnly: [],
          different: [],
          same: [],
        };

        await compareDirs(client, params.localPath, params.remotePath, recursive, result, "");

        const lines = [
          `Comparison: ${params.localPath} <-> ${params.remotePath}`,
          `  Same: ${result.same.length}`,
          `  Different size: ${result.different.length}`,
          `  Local only: ${result.localOnly.length}`,
          `  Remote only: ${result.remoteOnly.length}`,
        ];

        if (result.different.length > 0) lines.push(`\nDifferent:\n  ${result.different.join("\n  ")}`);
        if (result.localOnly.length > 0) lines.push(`\nLocal only:\n  ${result.localOnly.join("\n  ")}`);
        if (result.remoteOnly.length > 0) lines.push(`\nRemote only:\n  ${result.remoteOnly.join("\n  ")}`);

        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Compare failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_checksum",
    "Calculate checksum of a remote file for integrity verification",
    {
      connection: z.string().describe("Connection name"),
      path: z.string().describe("Remote file path"),
      algorithm: z.enum(["md5", "sha1", "sha256"]).optional().describe("Hash algorithm (default: md5)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const algorithm = params.algorithm || "md5";
        const content = await client.readFile(params.path);
        const hash = crypto.createHash(algorithm).update(content).digest("hex");

        return {
          content: [{
            type: "text",
            text: `${algorithm.toUpperCase()}: ${hash}\nFile: ${params.path}`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Checksum failed: ${error.message}` }], isError: true };
      }
    }
  );
}

async function findFiles(
  client: IFtpClient,
  dirPath: string,
  pattern: string,
  type: "file" | "directory" | "all",
  maxResults: number,
  maxDepth: number,
  depth: number,
  results: string[]
): Promise<void> {
  if (depth >= maxDepth || results.length >= maxResults) return;

  let entries: FileEntry[];
  try {
    entries = await client.list(dirPath);
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    if (results.length >= maxResults) return;

    const fullPath = dirPath.endsWith("/")
      ? `${dirPath}${entry.name}`
      : `${dirPath}/${entry.name}`;

    const matchType =
      type === "all" ||
      (type === "file" && entry.type === "file") ||
      (type === "directory" && entry.type === "directory");

    if (matchType && matchesPattern(entry.name, pattern)) {
      results.push(fullPath);
    }

    if (entry.type === "directory") {
      await findFiles(client, fullPath, pattern, type, maxResults, maxDepth, depth + 1, results);
    }
  }
}

async function compareDirs(
  client: IFtpClient,
  localDir: string,
  remoteDir: string,
  recursive: boolean,
  result: CompareResult,
  prefix: string
): Promise<void> {
  const localFiles = new Map<string, { isDir: boolean; size: number }>();
  const remoteFiles = new Map<string, { isDir: boolean; size: number }>();

  try {
    const entries = await fs.readdir(localDir, { withFileTypes: true });
    for (const e of entries) {
      const stat = await fs.stat(path.join(localDir, e.name));
      localFiles.set(e.name, { isDir: e.isDirectory(), size: stat.size });
    }
  } catch {
    // Local dir doesn't exist
  }

  try {
    const entries = await client.list(remoteDir);
    for (const e of entries) {
      if (e.name === "." || e.name === "..") continue;
      remoteFiles.set(e.name, { isDir: e.type === "directory", size: e.size });
    }
  } catch {
    // Remote dir doesn't exist
  }

  const allNames = new Set([...localFiles.keys(), ...remoteFiles.keys()]);
  for (const name of allNames) {
    const relativePath = prefix ? `${prefix}/${name}` : name;
    const local = localFiles.get(name);
    const remote = remoteFiles.get(name);

    if (local && !remote) {
      result.localOnly.push(relativePath);
    } else if (!local && remote) {
      result.remoteOnly.push(relativePath);
    } else if (local && remote) {
      if (local.isDir && remote.isDir && recursive) {
        await compareDirs(
          client,
          path.join(localDir, name),
          `${remoteDir}/${name}`,
          recursive,
          result,
          relativePath
        );
      } else if (!local.isDir && !remote.isDir) {
        if (local.size !== remote.size) {
          result.different.push(`${relativePath} (local: ${formatSize(local.size)}, remote: ${formatSize(remote.size)})`);
        } else {
          result.same.push(relativePath);
        }
      }
    }
  }
}
