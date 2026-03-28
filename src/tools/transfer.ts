import { z } from "zod";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { SyncResult, SyncDirection, IFtpClient, FileEntry } from "../types.js";
import { formatSize } from "../utils.js";

export function registerTransferTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_upload_directory",
    "Upload an entire local directory to the remote server recursively",
    {
      connection: z.string().describe("Connection name"),
      localPath: z.string().describe("Local directory path"),
      remotePath: z.string().describe("Remote destination directory"),
      overwrite: z.boolean().optional().describe("Overwrite existing files (default: true)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const overwrite = params.overwrite ?? true;
        const stats = { uploaded: 0, skipped: 0, errors: 0, totalBytes: 0 };

        await uploadDir(client, params.localPath, params.remotePath, overwrite, stats);

        return {
          content: [{
            type: "text",
            text: `Upload complete: ${stats.uploaded} files (${formatSize(stats.totalBytes)}), ${stats.skipped} skipped, ${stats.errors} errors`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Upload directory failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_download_directory",
    "Download an entire remote directory to a local path recursively",
    {
      connection: z.string().describe("Connection name"),
      remotePath: z.string().describe("Remote directory path"),
      localPath: z.string().describe("Local destination directory"),
      overwrite: z.boolean().optional().describe("Overwrite existing files (default: true)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const overwrite = params.overwrite ?? true;
        const stats = { downloaded: 0, skipped: 0, errors: 0, totalBytes: 0 };

        await downloadDir(client, params.remotePath, params.localPath, overwrite, stats);

        return {
          content: [{
            type: "text",
            text: `Download complete: ${stats.downloaded} files (${formatSize(stats.totalBytes)}), ${stats.skipped} skipped, ${stats.errors} errors`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Download directory failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_sync",
    "Synchronize local and remote directories (like FileZilla synchronized browsing)",
    {
      connection: z.string().describe("Connection name"),
      localPath: z.string().describe("Local directory path"),
      remotePath: z.string().describe("Remote directory path"),
      direction: z.enum(["local-to-remote", "remote-to-local", "bidirectional"]).describe("Sync direction"),
      deleteExtra: z.boolean().optional().describe("Delete files that don't exist on source side (default: false)"),
      dryRun: z.boolean().optional().describe("Only show what would change without actually syncing (default: false)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const result: SyncResult = {
          uploaded: [],
          downloaded: [],
          deleted: [],
          skipped: [],
          errors: [],
        };

        const direction = params.direction as SyncDirection;
        const deleteExtra = params.deleteExtra ?? false;
        const dryRun = params.dryRun ?? false;

        await syncDirs(
          client,
          params.localPath,
          params.remotePath,
          direction,
          deleteExtra,
          dryRun,
          result
        );

        const lines = [
          `Sync ${dryRun ? "(DRY RUN) " : ""}complete:`,
          `  Uploaded: ${result.uploaded.length}`,
          `  Downloaded: ${result.downloaded.length}`,
          `  Deleted: ${result.deleted.length}`,
          `  Skipped: ${result.skipped.length}`,
          `  Errors: ${result.errors.length}`,
        ];

        if (result.uploaded.length > 0) lines.push(`\nUploaded:\n  ${result.uploaded.join("\n  ")}`);
        if (result.downloaded.length > 0) lines.push(`\nDownloaded:\n  ${result.downloaded.join("\n  ")}`);
        if (result.deleted.length > 0) lines.push(`\nDeleted:\n  ${result.deleted.join("\n  ")}`);
        if (result.errors.length > 0) {
          lines.push(`\nErrors:\n  ${result.errors.map((e) => `${e.path}: ${e.error}`).join("\n  ")}`);
        }

        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Sync failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_mirror",
    "Mirror a remote directory to local or vice versa (one-way sync with delete)",
    {
      connection: z.string().describe("Connection name"),
      localPath: z.string().describe("Local directory path"),
      remotePath: z.string().describe("Remote directory path"),
      direction: z.enum(["local-to-remote", "remote-to-local"]).describe("Mirror direction"),
      dryRun: z.boolean().optional().describe("Only show what would change (default: false)"),
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const result: SyncResult = {
          uploaded: [],
          downloaded: [],
          deleted: [],
          skipped: [],
          errors: [],
        };

        await syncDirs(
          client,
          params.localPath,
          params.remotePath,
          params.direction as SyncDirection,
          true, // deleteExtra = true for mirror
          params.dryRun ?? false,
          result
        );

        const total = result.uploaded.length + result.downloaded.length + result.deleted.length;
        return {
          content: [{
            type: "text",
            text: `Mirror ${params.dryRun ? "(DRY RUN) " : ""}complete: ${total} changes (${result.uploaded.length} uploaded, ${result.downloaded.length} downloaded, ${result.deleted.length} deleted, ${result.errors.length} errors)`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Mirror failed: ${error.message}` }], isError: true };
      }
    }
  );
}

async function uploadDir(
  client: IFtpClient,
  localDir: string,
  remoteDir: string,
  overwrite: boolean,
  stats: { uploaded: number; skipped: number; errors: number; totalBytes: number }
): Promise<void> {
  try {
    await client.mkdir(remoteDir, true);
  } catch {
    // Directory may already exist
  }

  const entries = await fs.readdir(localDir, { withFileTypes: true });
  for (const entry of entries) {
    const localPath = path.join(localDir, entry.name);
    const remotePath = `${remoteDir}/${entry.name}`;

    if (entry.isDirectory()) {
      await uploadDir(client, localPath, remotePath, overwrite, stats);
    } else if (entry.isFile()) {
      try {
        if (!overwrite) {
          const exists = await client.exists(remotePath);
          if (exists) {
            stats.skipped++;
            continue;
          }
        }
        const stat = await fs.stat(localPath);
        await client.upload(localPath, remotePath);
        stats.uploaded++;
        stats.totalBytes += stat.size;
      } catch {
        stats.errors++;
      }
    }
  }
}

async function downloadDir(
  client: IFtpClient,
  remoteDir: string,
  localDir: string,
  overwrite: boolean,
  stats: { downloaded: number; skipped: number; errors: number; totalBytes: number }
): Promise<void> {
  await fs.mkdir(localDir, { recursive: true });

  const entries = await client.list(remoteDir);
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    const remotePath = `${remoteDir}/${entry.name}`;
    const localPath = path.join(localDir, entry.name);

    if (entry.type === "directory") {
      await downloadDir(client, remotePath, localPath, overwrite, stats);
    } else {
      try {
        if (!overwrite) {
          try {
            await fs.access(localPath);
            stats.skipped++;
            continue;
          } catch {
            // File doesn't exist locally, proceed
          }
        }
        await client.download(remotePath, localPath);
        stats.downloaded++;
        stats.totalBytes += entry.size;
      } catch {
        stats.errors++;
      }
    }
  }
}

async function syncDirs(
  client: IFtpClient,
  localDir: string,
  remoteDir: string,
  direction: SyncDirection,
  deleteExtra: boolean,
  dryRun: boolean,
  result: SyncResult
): Promise<void> {
  // Get local files
  let localEntries: Map<string, { isDir: boolean; size: number; mtime: number }> = new Map();
  try {
    const entries = await fs.readdir(localDir, { withFileTypes: true });
    for (const e of entries) {
      const fullPath = path.join(localDir, e.name);
      const stat = await fs.stat(fullPath);
      localEntries.set(e.name, {
        isDir: e.isDirectory(),
        size: stat.size,
        mtime: stat.mtimeMs,
      });
    }
  } catch {
    if (direction === "remote-to-local") {
      if (!dryRun) await fs.mkdir(localDir, { recursive: true });
    }
  }

  // Get remote files
  let remoteEntries: Map<string, FileEntry> = new Map();
  try {
    const entries = await client.list(remoteDir);
    for (const e of entries) {
      if (e.name === "." || e.name === "..") continue;
      remoteEntries.set(e.name, e);
    }
  } catch {
    if (direction === "local-to-remote") {
      if (!dryRun) {
        try { await client.mkdir(remoteDir, true); } catch {}
      }
    }
  }

  // Upload local-only or newer files
  if (direction === "local-to-remote" || direction === "bidirectional") {
    for (const [name, local] of localEntries) {
      const remotePath = `${remoteDir}/${name}`;
      const localPath = path.join(localDir, name);

      if (local.isDir) {
        await syncDirs(client, localPath, remotePath, direction, deleteExtra, dryRun, result);
      } else {
        const remote = remoteEntries.get(name);
        if (!remote || remote.size !== local.size) {
          if (!dryRun) {
            try {
              await client.upload(localPath, remotePath);
            } catch (err: any) {
              result.errors.push({ path: remotePath, error: err.message });
              continue;
            }
          }
          result.uploaded.push(remotePath);
        } else {
          result.skipped.push(name);
        }
      }
    }
  }

  // Download remote-only or newer files
  if (direction === "remote-to-local" || direction === "bidirectional") {
    for (const [name, remote] of remoteEntries) {
      const remotePath = `${remoteDir}/${name}`;
      const localPath = path.join(localDir, name);

      if (remote.type === "directory") {
        await syncDirs(client, localPath, remotePath, direction, deleteExtra, dryRun, result);
      } else {
        const local = localEntries.get(name);
        if (!local || local.size !== remote.size) {
          // Skip if already uploaded in local-to-remote pass
          if (direction === "bidirectional" && result.uploaded.includes(remotePath)) continue;
          if (!dryRun) {
            try {
              await client.download(remotePath, localPath);
            } catch (err: any) {
              result.errors.push({ path: localPath, error: err.message });
              continue;
            }
          }
          result.downloaded.push(localPath);
        }
      }
    }
  }

  // Delete extra files
  if (deleteExtra) {
    if (direction === "local-to-remote") {
      for (const [name] of remoteEntries) {
        if (!localEntries.has(name)) {
          const remotePath = `${remoteDir}/${name}`;
          if (!dryRun) {
            try {
              const re = remoteEntries.get(name)!;
              if (re.type === "directory") await client.rmdir(remotePath, true);
              else await client.delete(remotePath);
            } catch (err: any) {
              result.errors.push({ path: remotePath, error: err.message });
              continue;
            }
          }
          result.deleted.push(remotePath);
        }
      }
    }
    if (direction === "remote-to-local") {
      for (const [name] of localEntries) {
        if (!remoteEntries.has(name)) {
          const localPath = path.join(localDir, name);
          if (!dryRun) {
            try {
              const stat = await fs.stat(localPath);
              if (stat.isDirectory()) await fs.rm(localPath, { recursive: true });
              else await fs.unlink(localPath);
            } catch (err: any) {
              result.errors.push({ path: localPath, error: err.message });
              continue;
            }
          }
          result.deleted.push(localPath);
        }
      }
    }
  }
}
