import { TransferMode } from "./types.js";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";

const TEXT_EXTENSIONS = new Set([
  ".txt", ".html", ".htm", ".css", ".js", ".ts", ".jsx", ".tsx",
  ".json", ".xml", ".svg", ".csv", ".md", ".yaml", ".yml",
  ".ini", ".cfg", ".conf", ".log", ".sh", ".bash", ".zsh",
  ".py", ".rb", ".php", ".java", ".c", ".cpp", ".h", ".hpp",
  ".sql", ".env", ".gitignore", ".dockerignore", ".editorconfig",
]);

export function detectTransferMode(filePath: string, mode: TransferMode = "auto"): "binary" | "ascii" {
  if (mode === "binary" || mode === "ascii") return mode;
  const ext = path.extname(filePath).toLowerCase();
  return TEXT_EXTENSIONS.has(ext) ? "ascii" : "binary";
}

export function normalizePath(remotePath: string): string {
  if (!remotePath.startsWith("/")) {
    return remotePath;
  }
  return path.posix.normalize(remotePath);
}

export function joinRemotePath(base: string, ...parts: string[]): string {
  return path.posix.join(base, ...parts);
}

export async function fileChecksum(filePath: string, algorithm = "md5"): Promise<string> {
  const content = await fs.readFile(filePath);
  return crypto.createHash(algorithm).update(content).digest("hex");
}

export function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export function formatPermissions(mode: number): string {
  const perms = ["---", "--x", "-w-", "-wx", "r--", "r-x", "rw-", "rwx"];
  const owner = perms[(mode >> 6) & 7];
  const group = perms[(mode >> 3) & 7];
  const other = perms[mode & 7];
  return `${owner}${group}${other}`;
}

export function parsePermissionString(perm: string): number {
  if (/^\d{3,4}$/.test(perm)) {
    return parseInt(perm, 8);
  }
  throw new Error(`Invalid permission string: ${perm}. Use octal format like 755 or 644.`);
}

export function matchesPattern(name: string, pattern: string): boolean {
  const regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${regexStr}$`, "i").test(name);
}

export const SITES_DIR = path.join(
  process.env.HOME || process.env.USERPROFILE || "~",
  ".ftp-mcp"
);

export const SITES_FILE = path.join(SITES_DIR, "sites.json");

export const DEFAULT_IDLE_TIMEOUT = 5 * 60 * 1000; // 5 minutes
export const MAX_CONNECTIONS = 10;
