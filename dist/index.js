#!/usr/bin/env node

// src/index.ts
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

// src/server.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// src/connections/ftp-client.ts
import * as ftp from "basic-ftp";
import * as fs2 from "fs/promises";
import * as path2 from "path";
import { Readable, Writable } from "stream";

// src/utils.ts
import * as path from "path";
import * as crypto from "crypto";
import * as fs from "fs/promises";
var TEXT_EXTENSIONS = /* @__PURE__ */ new Set([
  ".txt",
  ".html",
  ".htm",
  ".css",
  ".js",
  ".ts",
  ".jsx",
  ".tsx",
  ".json",
  ".xml",
  ".svg",
  ".csv",
  ".md",
  ".yaml",
  ".yml",
  ".ini",
  ".cfg",
  ".conf",
  ".log",
  ".sh",
  ".bash",
  ".zsh",
  ".py",
  ".rb",
  ".php",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".sql",
  ".env",
  ".gitignore",
  ".dockerignore",
  ".editorconfig"
]);
function detectTransferMode(filePath, mode = "auto") {
  if (mode === "binary" || mode === "ascii") return mode;
  const ext = path.extname(filePath).toLowerCase();
  return TEXT_EXTENSIONS.has(ext) ? "ascii" : "binary";
}
function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}
function matchesPattern(name, pattern) {
  const regexStr = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${regexStr}$`, "i").test(name);
}
var SITES_DIR = path.join(
  process.env.HOME || process.env.USERPROFILE || "~",
  ".ftp-mcp"
);
var SITES_FILE = path.join(SITES_DIR, "sites.json");
var DEFAULT_IDLE_TIMEOUT = 5 * 60 * 1e3;
var MAX_CONNECTIONS = 10;

// src/connections/ftp-client.ts
var FtpClient = class {
  client;
  _connected = false;
  constructor() {
    this.client = new ftp.Client();
    this.client.ftp.verbose = false;
  }
  async connect(config) {
    const secure = config.protocol === "ftps";
    await this.client.access({
      host: config.host,
      port: config.port || (secure ? 990 : 21),
      user: config.username,
      password: config.password || "",
      secure,
      secureOptions: secure ? {
        rejectUnauthorized: config.tlsOptions?.rejectUnauthorized ?? true,
        minVersion: config.tlsOptions?.minVersion
      } : void 0
    });
    this._connected = true;
  }
  async disconnect() {
    this.client.close();
    this._connected = false;
  }
  isConnected() {
    return this._connected && !this.client.closed;
  }
  async pwd() {
    return this.client.pwd();
  }
  async cd(remotePath) {
    await this.client.cd(remotePath);
  }
  async list(remotePath) {
    const items = await this.client.list(remotePath);
    return items.map((item) => ({
      name: item.name,
      type: item.isDirectory ? "directory" : item.isSymbolicLink ? "symlink" : item.isFile ? "file" : "unknown",
      size: item.size,
      modifiedDate: item.rawModifiedAt || item.modifiedAt?.toISOString() || "",
      permissions: item.permissions ? `${item.permissions.user}${item.permissions.group}${item.permissions.world}` : void 0,
      owner: item.user ? String(item.user) : void 0,
      group: item.group ? String(item.group) : void 0
    }));
  }
  async upload(localPath, remotePath, mode = "auto") {
    const transferType = detectTransferMode(localPath, mode);
    this.client.ftp.dataType = transferType === "ascii" ? "ascii" : void 0;
    await this.client.uploadFrom(localPath, remotePath);
  }
  async download(remotePath, localPath) {
    const dir = path2.dirname(localPath);
    await fs2.mkdir(dir, { recursive: true });
    await this.client.downloadTo(localPath, remotePath);
  }
  async delete(remotePath) {
    await this.client.remove(remotePath);
  }
  async rename(oldPath, newPath) {
    await this.client.rename(oldPath, newPath);
  }
  async mkdir(remotePath, recursive = false) {
    if (recursive) {
      await this.client.ensureDir(remotePath);
      await this.client.cd("/");
    } else {
      await this.client.send(`MKD ${remotePath}`);
    }
  }
  async rmdir(remotePath, recursive = false) {
    if (recursive) {
      await this.client.removeDir(remotePath);
    } else {
      await this.client.send(`RMD ${remotePath}`);
    }
  }
  async stat(remotePath) {
    const dir = path2.posix.dirname(remotePath);
    const name = path2.posix.basename(remotePath);
    const items = await this.list(dir);
    const item = items.find((i) => i.name === name);
    if (!item) throw new Error(`Not found: ${remotePath}`);
    return item;
  }
  async exists(remotePath) {
    try {
      await this.stat(remotePath);
      return true;
    } catch {
      return false;
    }
  }
  async chmod(remotePath, mode) {
    const octal = typeof mode === "number" ? mode.toString(8) : mode;
    await this.client.send(`SITE CHMOD ${octal} ${remotePath}`);
  }
  async readFile(remotePath) {
    const chunks = [];
    const writable = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.from(chunk));
        callback();
      }
    });
    await this.client.downloadTo(writable, remotePath);
    return Buffer.concat(chunks).toString("utf-8");
  }
  async writeFile(remotePath, content) {
    const readable = Readable.from(Buffer.from(content, "utf-8"));
    await this.client.uploadFrom(readable, remotePath);
  }
  async appendFile(remotePath, content) {
    const readable = Readable.from(Buffer.from(content, "utf-8"));
    await this.client.appendFrom(readable, remotePath);
  }
  getRawClient() {
    return this.client;
  }
};

// src/connections/sftp-client.ts
import SftpClient from "ssh2-sftp-client";
import * as fs3 from "fs/promises";
import * as path3 from "path";
var SftpClientWrapper = class {
  client;
  _connected = false;
  _cwd = "/";
  constructor() {
    this.client = new SftpClient();
  }
  async connect(config) {
    const connectOpts = {
      host: config.host,
      port: config.port || 22,
      username: config.username
    };
    if (config.privateKeyPath) {
      connectOpts.privateKey = await fs3.readFile(config.privateKeyPath, "utf-8");
      if (config.passphrase) {
        connectOpts.passphrase = config.passphrase;
      }
    } else {
      connectOpts.password = config.password || "";
    }
    await this.client.connect(connectOpts);
    this._connected = true;
    this._cwd = config.remotePath || "/";
  }
  async disconnect() {
    await this.client.end();
    this._connected = false;
  }
  isConnected() {
    return this._connected;
  }
  async pwd() {
    return this._cwd;
  }
  async cd(remotePath) {
    const target = this.resolve(remotePath);
    const stat3 = await this.client.stat(target);
    if (!stat3.isDirectory) {
      throw new Error(`Not a directory: ${target}`);
    }
    this._cwd = target;
  }
  async list(remotePath) {
    const target = remotePath ? this.resolve(remotePath) : this._cwd;
    const items = await this.client.list(target);
    return items.map((item) => ({
      name: item.name,
      type: item.type === "d" ? "directory" : item.type === "l" ? "symlink" : item.type === "-" ? "file" : "unknown",
      size: item.size,
      modifiedDate: new Date(item.modifyTime).toISOString(),
      permissions: item.rights ? `${item.rights.user}${item.rights.group}${item.rights.other}` : void 0,
      owner: item.owner ? String(item.owner) : void 0,
      group: item.group ? String(item.group) : void 0
    }));
  }
  async upload(localPath, remotePath, _mode = "auto") {
    const target = this.resolve(remotePath);
    await this.client.put(localPath, target);
  }
  async download(remotePath, localPath) {
    const source = this.resolve(remotePath);
    const dir = path3.dirname(localPath);
    await fs3.mkdir(dir, { recursive: true });
    await this.client.get(source, localPath);
  }
  async delete(remotePath) {
    const target = this.resolve(remotePath);
    await this.client.delete(target);
  }
  async rename(oldPath, newPath) {
    await this.client.rename(this.resolve(oldPath), this.resolve(newPath));
  }
  async mkdir(remotePath, recursive = false) {
    const target = this.resolve(remotePath);
    await this.client.mkdir(target, recursive);
  }
  async rmdir(remotePath, recursive = false) {
    const target = this.resolve(remotePath);
    if (recursive) {
      await this.client.rmdir(target, true);
    } else {
      await this.client.rmdir(target);
    }
  }
  async stat(remotePath) {
    const target = this.resolve(remotePath);
    const s = await this.client.stat(target);
    return {
      name: path3.posix.basename(target),
      type: s.isDirectory ? "directory" : s.isFile ? "file" : "unknown",
      size: s.size,
      modifiedDate: new Date(s.modifyTime).toISOString(),
      permissions: s.mode ? (s.mode & 511).toString(8) : void 0,
      owner: s.uid !== void 0 ? String(s.uid) : void 0,
      group: s.gid !== void 0 ? String(s.gid) : void 0
    };
  }
  async exists(remotePath) {
    const target = this.resolve(remotePath);
    const result = await this.client.exists(target);
    return result !== false;
  }
  async chmod(remotePath, mode) {
    const target = this.resolve(remotePath);
    const numMode = typeof mode === "string" ? parseInt(mode, 8) : mode;
    await this.client.chmod(target, numMode);
  }
  async chown(remotePath, uid, gid) {
    const target = this.resolve(remotePath);
    const sftpHandle = this.client.sftp;
    if (sftpHandle && typeof sftpHandle.chown === "function") {
      await new Promise((resolve, reject) => {
        sftpHandle.chown(target, uid, gid, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    } else {
      throw new Error("chown not supported on this connection");
    }
  }
  async readFile(remotePath) {
    const target = this.resolve(remotePath);
    const buffer = await this.client.get(target);
    if (Buffer.isBuffer(buffer)) {
      return buffer.toString("utf-8");
    }
    const chunks = [];
    return new Promise((resolve, reject) => {
      buffer.on("data", (chunk) => chunks.push(chunk));
      buffer.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
      buffer.on("error", reject);
    });
  }
  async writeFile(remotePath, content) {
    const target = this.resolve(remotePath);
    const buffer = Buffer.from(content, "utf-8");
    await this.client.put(buffer, target);
  }
  async appendFile(remotePath, content) {
    const target = this.resolve(remotePath);
    const existing = await this.readFile(target).catch(() => "");
    await this.writeFile(target, existing + content);
  }
  resolve(p) {
    if (p.startsWith("/")) return p;
    return path3.posix.join(this._cwd, p);
  }
  getRawClient() {
    return this.client;
  }
};

// src/connections/manager.ts
var ConnectionManager = class {
  connections = /* @__PURE__ */ new Map();
  idleTimeout;
  constructor(idleTimeout = DEFAULT_IDLE_TIMEOUT) {
    this.idleTimeout = idleTimeout;
  }
  async connect(name, config) {
    if (this.connections.size >= MAX_CONNECTIONS && !this.connections.has(name)) {
      throw new Error(
        `Maximum connections (${MAX_CONNECTIONS}) reached. Disconnect one first.`
      );
    }
    if (this.connections.has(name)) {
      await this.disconnect(name);
    }
    const client = config.protocol === "sftp" ? new SftpClientWrapper() : new FtpClient();
    await client.connect(config);
    const cwd = await client.pwd();
    const conn = {
      client,
      config,
      cwd,
      lastActivity: Date.now(),
      idleTimer: null
    };
    this.connections.set(name, conn);
    this.resetIdleTimer(name);
  }
  async disconnect(name) {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`No connection named "${name}"`);
    if (conn.idleTimer) clearTimeout(conn.idleTimer);
    try {
      await conn.client.disconnect();
    } catch {
    }
    this.connections.delete(name);
  }
  async disconnectAll() {
    const names = [...this.connections.keys()];
    await Promise.allSettled(names.map((n) => this.disconnect(n)));
  }
  getClient(name) {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`No connection named "${name}". Connect first.`);
    conn.lastActivity = Date.now();
    this.resetIdleTimer(name);
    return conn.client;
  }
  async ensureConnected(name) {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`No connection named "${name}". Connect first.`);
    if (!conn.client.isConnected()) {
      await conn.client.connect(conn.config);
      try {
        await conn.client.cd(conn.cwd);
      } catch {
      }
    }
    conn.lastActivity = Date.now();
    this.resetIdleTimer(name);
    return conn.client;
  }
  updateCwd(name, cwd) {
    const conn = this.connections.get(name);
    if (conn) conn.cwd = cwd;
  }
  listConnections() {
    return [...this.connections.entries()].map(([name, conn]) => ({
      name,
      config: {
        name: conn.config.name,
        host: conn.config.host,
        port: conn.config.port,
        protocol: conn.config.protocol,
        username: conn.config.username,
        remotePath: conn.config.remotePath,
        transferMode: conn.config.transferMode
      },
      connected: conn.client.isConnected(),
      cwd: conn.cwd,
      lastActivity: conn.lastActivity
    }));
  }
  getConnectionInfo(name) {
    const conn = this.connections.get(name);
    if (!conn) return void 0;
    return {
      name,
      config: {
        name: conn.config.name,
        host: conn.config.host,
        port: conn.config.port,
        protocol: conn.config.protocol,
        username: conn.config.username,
        remotePath: conn.config.remotePath,
        transferMode: conn.config.transferMode
      },
      connected: conn.client.isConnected(),
      cwd: conn.cwd,
      lastActivity: conn.lastActivity
    };
  }
  hasConnection(name) {
    return this.connections.has(name);
  }
  resetIdleTimer(name) {
    const conn = this.connections.get(name);
    if (!conn) return;
    if (conn.idleTimer) clearTimeout(conn.idleTimer);
    conn.idleTimer = setTimeout(async () => {
      try {
        await this.disconnect(name);
      } catch {
        this.connections.delete(name);
      }
    }, this.idleTimeout);
  }
};

// src/tools/connection.ts
import { z as z2 } from "zod";

// src/tools/site-manager.ts
import { z } from "zod";
import * as fs4 from "fs/promises";
async function loadSites() {
  try {
    const data = await fs4.readFile(SITES_FILE, "utf-8");
    return JSON.parse(data);
  } catch {
    return [];
  }
}
async function saveSites(sites) {
  await fs4.mkdir(SITES_DIR, { recursive: true });
  await fs4.writeFile(SITES_FILE, JSON.stringify(sites, null, 2), { mode: 384 });
}
function registerSiteManagerTools(server) {
  server.tool(
    "ftp_add_site",
    "Save a connection profile to the site manager",
    {
      name: z.string().describe("Unique site name"),
      host: z.string().describe("Server hostname or IP"),
      port: z.number().optional().describe("Server port"),
      protocol: z.enum(["ftp", "ftps", "sftp"]).describe("Protocol"),
      username: z.string().describe("Username"),
      password: z.string().optional().describe("Password"),
      privateKeyPath: z.string().optional().describe("Path to SSH private key"),
      passphrase: z.string().optional().describe("Private key passphrase"),
      remotePath: z.string().optional().describe("Default remote directory")
    },
    async (params) => {
      try {
        const sites = await loadSites();
        const existing = sites.findIndex((s) => s.name === params.name);
        const site = {
          name: params.name,
          host: params.host,
          port: params.port || (params.protocol === "sftp" ? 22 : params.protocol === "ftps" ? 990 : 21),
          protocol: params.protocol,
          username: params.username,
          password: params.password,
          privateKeyPath: params.privateKeyPath,
          passphrase: params.passphrase,
          remotePath: params.remotePath
        };
        if (existing >= 0) {
          sites[existing] = site;
        } else {
          sites.push(site);
        }
        await saveSites(sites);
        return {
          content: [{
            type: "text",
            text: `Site "${params.name}" ${existing >= 0 ? "updated" : "added"} successfully.`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_remove_site",
    "Remove a saved site from the site manager",
    {
      name: z.string().describe("Site name to remove")
    },
    async (params) => {
      try {
        const sites = await loadSites();
        const filtered = sites.filter((s) => s.name !== params.name);
        if (filtered.length === sites.length) {
          return { content: [{ type: "text", text: `Site "${params.name}" not found.` }] };
        }
        await saveSites(filtered);
        return { content: [{ type: "text", text: `Site "${params.name}" removed.` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_list_sites",
    "List all saved connection profiles",
    {},
    async () => {
      try {
        const sites = await loadSites();
        if (sites.length === 0) {
          return { content: [{ type: "text", text: "No saved sites. Use ftp_add_site to add one." }] };
        }
        const lines = sites.map(
          (s) => `${s.name}: ${s.protocol.toUpperCase()} ${s.username}@${s.host}:${s.port}` + (s.remotePath ? ` (${s.remotePath})` : "")
        );
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_edit_site",
    "Update specific fields of a saved site profile",
    {
      name: z.string().describe("Site name to edit"),
      host: z.string().optional(),
      port: z.number().optional(),
      protocol: z.enum(["ftp", "ftps", "sftp"]).optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      privateKeyPath: z.string().optional(),
      passphrase: z.string().optional(),
      remotePath: z.string().optional()
    },
    async (params) => {
      try {
        const sites = await loadSites();
        const idx = sites.findIndex((s) => s.name === params.name);
        if (idx < 0) {
          return { content: [{ type: "text", text: `Site "${params.name}" not found.` }] };
        }
        const site = sites[idx];
        if (params.host !== void 0) site.host = params.host;
        if (params.port !== void 0) site.port = params.port;
        if (params.protocol !== void 0) site.protocol = params.protocol;
        if (params.username !== void 0) site.username = params.username;
        if (params.password !== void 0) site.password = params.password;
        if (params.privateKeyPath !== void 0) site.privateKeyPath = params.privateKeyPath;
        if (params.passphrase !== void 0) site.passphrase = params.passphrase;
        if (params.remotePath !== void 0) site.remotePath = params.remotePath;
        await saveSites(sites);
        return { content: [{ type: "text", text: `Site "${params.name}" updated.` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}

// src/tools/connection.ts
function registerConnectionTools(server, manager) {
  server.tool(
    "ftp_connect",
    "Connect to an FTP/FTPS/SFTP server using credentials or a saved site name",
    {
      name: z2.string().describe("Connection name (identifier for this session)"),
      host: z2.string().optional().describe("Server hostname or IP"),
      port: z2.number().optional().describe("Server port (default: 21 for FTP, 990 for FTPS, 22 for SFTP)"),
      protocol: z2.enum(["ftp", "ftps", "sftp"]).optional().describe("Protocol to use"),
      username: z2.string().optional().describe("Username"),
      password: z2.string().optional().describe("Password"),
      privateKeyPath: z2.string().optional().describe("Path to SSH private key (SFTP)"),
      passphrase: z2.string().optional().describe("Private key passphrase"),
      remotePath: z2.string().optional().describe("Initial remote directory"),
      site: z2.string().optional().describe("Saved site name from site manager (overrides other params)"),
      rejectUnauthorized: z2.boolean().optional().describe("Verify TLS certificate (FTPS, default: true)")
    },
    async (params) => {
      try {
        let config;
        if (params.site) {
          const sites = await loadSites();
          const siteConfig = sites.find((s) => s.name === params.site);
          if (!siteConfig) {
            return { content: [{ type: "text", text: `Site "${params.site}" not found. Use ftp_list_sites to see available sites.` }] };
          }
          config = siteConfig;
        } else {
          if (!params.host) {
            return { content: [{ type: "text", text: "Either 'host' or 'site' is required." }] };
          }
          config = {
            name: params.name,
            host: params.host,
            port: params.port || getDefaultPort(params.protocol || "ftp"),
            protocol: params.protocol || "ftp",
            username: params.username || "anonymous",
            password: params.password,
            privateKeyPath: params.privateKeyPath,
            passphrase: params.passphrase,
            remotePath: params.remotePath,
            tlsOptions: params.rejectUnauthorized !== void 0 ? { rejectUnauthorized: params.rejectUnauthorized } : void 0
          };
        }
        await manager.connect(params.name, config);
        const info = manager.getConnectionInfo(params.name);
        return {
          content: [{
            type: "text",
            text: `Connected to ${config.host}:${config.port} via ${config.protocol.toUpperCase()}
Connection name: ${params.name}
Working directory: ${info?.cwd || "/"}`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Connection failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_disconnect",
    "Disconnect a named connection",
    {
      name: z2.string().describe("Connection name to disconnect")
    },
    async (params) => {
      try {
        await manager.disconnect(params.name);
        return { content: [{ type: "text", text: `Disconnected "${params.name}"` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_list_connections",
    "List all active connections with status",
    {},
    async () => {
      const conns = manager.listConnections();
      if (conns.length === 0) {
        return { content: [{ type: "text", text: "No active connections." }] };
      }
      const lines = conns.map(
        (c) => `${c.name}: ${c.config.protocol.toUpperCase()} ${c.config.host}:${c.config.port} | Connected: ${c.connected} | CWD: ${c.cwd} | Last activity: ${new Date(c.lastActivity).toISOString()}`
      );
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );
  server.tool(
    "ftp_connection_info",
    "Get detailed info about a specific connection",
    {
      name: z2.string().describe("Connection name")
    },
    async (params) => {
      const info = manager.getConnectionInfo(params.name);
      if (!info) {
        return { content: [{ type: "text", text: `No connection named "${params.name}"` }], isError: true };
      }
      return {
        content: [{
          type: "text",
          text: JSON.stringify(info, null, 2)
        }]
      };
    }
  );
}
function getDefaultPort(protocol) {
  switch (protocol) {
    case "ftps":
      return 990;
    case "sftp":
      return 22;
    default:
      return 21;
  }
}

// src/tools/navigation.ts
import { z as z3 } from "zod";
function registerNavigationTools(server, manager) {
  server.tool(
    "ftp_pwd",
    "Print the current working directory on the remote server",
    {
      connection: z3.string().describe("Connection name")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const cwd = await client.pwd();
        manager.updateCwd(params.connection, cwd);
        return { content: [{ type: "text", text: cwd }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_cd",
    "Change the remote working directory",
    {
      connection: z3.string().describe("Connection name"),
      path: z3.string().describe("Remote directory path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.cd(params.path);
        const cwd = await client.pwd();
        manager.updateCwd(params.connection, cwd);
        return { content: [{ type: "text", text: `Changed directory to: ${cwd}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_list",
    "List directory contents with details (permissions, size, date, type)",
    {
      connection: z3.string().describe("Connection name"),
      path: z3.string().optional().describe("Remote directory path (defaults to cwd)"),
      showHidden: z3.boolean().optional().describe("Show hidden files (starting with .)")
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
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_tree",
    "Recursively list directory tree structure with depth limit",
    {
      connection: z3.string().describe("Connection name"),
      path: z3.string().optional().describe("Root path (defaults to cwd)"),
      maxDepth: z3.number().optional().describe("Maximum depth (default: 3)"),
      showFiles: z3.boolean().optional().describe("Include files in tree (default: true)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const maxDepth = params.maxDepth ?? 3;
        const showFiles = params.showFiles ?? true;
        const basePath = params.path || await client.pwd();
        const lines = [basePath];
        await buildTree(client, basePath, "", maxDepth, showFiles, lines, 0);
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}
async function buildTree(client, dirPath, prefix, maxDepth, showFiles, lines, depth) {
  if (depth >= maxDepth) return;
  let entries;
  try {
    entries = await client.list(dirPath);
  } catch {
    return;
  }
  entries = entries.filter((e) => !e.name.startsWith("."));
  if (!showFiles) {
    entries = entries.filter((e) => e.type === "directory");
  }
  entries.sort((a, b) => {
    if (a.type === "directory" && b.type !== "directory") return -1;
    if (a.type !== "directory" && b.type === "directory") return 1;
    return a.name.localeCompare(b.name);
  });
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const isLast = i === entries.length - 1;
    const connector = isLast ? "\u2514\u2500\u2500 " : "\u251C\u2500\u2500 ";
    const childPrefix = isLast ? "    " : "\u2502   ";
    const icon = entry.type === "directory" ? "\u{1F4C1} " : "";
    lines.push(`${prefix}${connector}${icon}${entry.name}`);
    if (entry.type === "directory") {
      const childPath = dirPath.endsWith("/") ? `${dirPath}${entry.name}` : `${dirPath}/${entry.name}`;
      await buildTree(client, childPath, `${prefix}${childPrefix}`, maxDepth, showFiles, lines, depth + 1);
    }
  }
}

// src/tools/file-ops.ts
import { z as z4 } from "zod";
function registerFileOpsTools(server, manager) {
  server.tool(
    "ftp_upload",
    "Upload a local file to the remote server",
    {
      connection: z4.string().describe("Connection name"),
      localPath: z4.string().describe("Local file path"),
      remotePath: z4.string().describe("Remote destination path"),
      mode: z4.enum(["binary", "ascii", "auto"]).optional().describe("Transfer mode (default: auto)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.upload(params.localPath, params.remotePath, params.mode || "auto");
        return { content: [{ type: "text", text: `Uploaded: ${params.localPath} -> ${params.remotePath}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Upload failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_download",
    "Download a remote file to a local path",
    {
      connection: z4.string().describe("Connection name"),
      remotePath: z4.string().describe("Remote file path"),
      localPath: z4.string().describe("Local destination path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.download(params.remotePath, params.localPath);
        return { content: [{ type: "text", text: `Downloaded: ${params.remotePath} -> ${params.localPath}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Download failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_delete",
    "Delete a remote file",
    {
      connection: z4.string().describe("Connection name"),
      path: z4.string().describe("Remote file path to delete")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.delete(params.path);
        return { content: [{ type: "text", text: `Deleted: ${params.path}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Delete failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_rename",
    "Rename a remote file or directory",
    {
      connection: z4.string().describe("Connection name"),
      oldPath: z4.string().describe("Current remote path"),
      newPath: z4.string().describe("New remote path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.rename(params.oldPath, params.newPath);
        return { content: [{ type: "text", text: `Renamed: ${params.oldPath} -> ${params.newPath}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Rename failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_move",
    "Move a remote file to a new location",
    {
      connection: z4.string().describe("Connection name"),
      sourcePath: z4.string().describe("Current remote path"),
      destPath: z4.string().describe("Destination remote path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.rename(params.sourcePath, params.destPath);
        return { content: [{ type: "text", text: `Moved: ${params.sourcePath} -> ${params.destPath}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Move failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_copy",
    "Copy a remote file (downloads then re-uploads to new location)",
    {
      connection: z4.string().describe("Connection name"),
      sourcePath: z4.string().describe("Source remote path"),
      destPath: z4.string().describe("Destination remote path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const content = await client.readFile(params.sourcePath);
        await client.writeFile(params.destPath, content);
        return { content: [{ type: "text", text: `Copied: ${params.sourcePath} -> ${params.destPath}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Copy failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_read",
    "Read the contents of a remote text file",
    {
      connection: z4.string().describe("Connection name"),
      path: z4.string().describe("Remote file path"),
      maxSize: z4.number().optional().describe("Maximum file size in bytes to read (default: 1MB)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const maxSize = params.maxSize || 1024 * 1024;
        const stat3 = await client.stat(params.path);
        if (stat3.size > maxSize) {
          return {
            content: [{
              type: "text",
              text: `File too large: ${formatSize(stat3.size)} (max: ${formatSize(maxSize)}). Use ftp_download instead.`
            }],
            isError: true
          };
        }
        const content = await client.readFile(params.path);
        return { content: [{ type: "text", text: content }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Read failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_write",
    "Write content directly to a remote file",
    {
      connection: z4.string().describe("Connection name"),
      path: z4.string().describe("Remote file path"),
      content: z4.string().describe("Content to write")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.writeFile(params.path, params.content);
        return { content: [{ type: "text", text: `Written ${params.content.length} bytes to ${params.path}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Write failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_append",
    "Append content to an existing remote file",
    {
      connection: z4.string().describe("Connection name"),
      path: z4.string().describe("Remote file path"),
      content: z4.string().describe("Content to append")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.appendFile(params.path, params.content);
        return { content: [{ type: "text", text: `Appended ${params.content.length} bytes to ${params.path}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Append failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_stat",
    "Get file or directory info (size, modified date, permissions, type)",
    {
      connection: z4.string().describe("Connection name"),
      path: z4.string().describe("Remote path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const stat3 = await client.stat(params.path);
        const lines = [
          `Name: ${stat3.name}`,
          `Type: ${stat3.type}`,
          `Size: ${formatSize(stat3.size)} (${stat3.size} bytes)`,
          `Modified: ${stat3.modifiedDate}`,
          stat3.permissions ? `Permissions: ${stat3.permissions}` : null,
          stat3.owner ? `Owner: ${stat3.owner}` : null,
          stat3.group ? `Group: ${stat3.group}` : null
        ].filter(Boolean);
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Stat failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_exists",
    "Check if a remote path exists",
    {
      connection: z4.string().describe("Connection name"),
      path: z4.string().describe("Remote path to check")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const exists = await client.exists(params.path);
        return { content: [{ type: "text", text: exists ? `Exists: ${params.path}` : `Not found: ${params.path}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}

// src/tools/dir-ops.ts
import { z as z5 } from "zod";
function registerDirOpsTools(server, manager) {
  server.tool(
    "ftp_mkdir",
    "Create a remote directory",
    {
      connection: z5.string().describe("Connection name"),
      path: z5.string().describe("Remote directory path to create"),
      recursive: z5.boolean().optional().describe("Create parent directories if needed (default: false)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.mkdir(params.path, params.recursive ?? false);
        return { content: [{ type: "text", text: `Created directory: ${params.path}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Mkdir failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_rmdir",
    "Remove a remote directory",
    {
      connection: z5.string().describe("Connection name"),
      path: z5.string().describe("Remote directory path to remove"),
      recursive: z5.boolean().optional().describe("Remove directory and all contents (default: false)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        await client.rmdir(params.path, params.recursive ?? false);
        return { content: [{ type: "text", text: `Removed directory: ${params.path}` }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Rmdir failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_dir_size",
    "Calculate the total size of a remote directory recursively",
    {
      connection: z5.string().describe("Connection name"),
      path: z5.string().describe("Remote directory path")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const { totalSize, fileCount, dirCount } = await calcDirSize(client, params.path);
        return {
          content: [{
            type: "text",
            text: `Directory: ${params.path}
Total size: ${formatSize(totalSize)} (${totalSize} bytes)
Files: ${fileCount}
Directories: ${dirCount}`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}
async function calcDirSize(client, dirPath) {
  let totalSize = 0;
  let fileCount = 0;
  let dirCount = 0;
  const entries = await client.list(dirPath);
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    const fullPath = dirPath.endsWith("/") ? `${dirPath}${entry.name}` : `${dirPath}/${entry.name}`;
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

// src/tools/transfer.ts
import { z as z6 } from "zod";
import * as fs5 from "fs/promises";
import * as path4 from "path";
function registerTransferTools(server, manager) {
  server.tool(
    "ftp_upload_directory",
    "Upload an entire local directory to the remote server recursively",
    {
      connection: z6.string().describe("Connection name"),
      localPath: z6.string().describe("Local directory path"),
      remotePath: z6.string().describe("Remote destination directory"),
      overwrite: z6.boolean().optional().describe("Overwrite existing files (default: true)")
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
            text: `Upload complete: ${stats.uploaded} files (${formatSize(stats.totalBytes)}), ${stats.skipped} skipped, ${stats.errors} errors`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Upload directory failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_download_directory",
    "Download an entire remote directory to a local path recursively",
    {
      connection: z6.string().describe("Connection name"),
      remotePath: z6.string().describe("Remote directory path"),
      localPath: z6.string().describe("Local destination directory"),
      overwrite: z6.boolean().optional().describe("Overwrite existing files (default: true)")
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
            text: `Download complete: ${stats.downloaded} files (${formatSize(stats.totalBytes)}), ${stats.skipped} skipped, ${stats.errors} errors`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Download directory failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_sync",
    "Synchronize local and remote directories (like FileZilla synchronized browsing)",
    {
      connection: z6.string().describe("Connection name"),
      localPath: z6.string().describe("Local directory path"),
      remotePath: z6.string().describe("Remote directory path"),
      direction: z6.enum(["local-to-remote", "remote-to-local", "bidirectional"]).describe("Sync direction"),
      deleteExtra: z6.boolean().optional().describe("Delete files that don't exist on source side (default: false)"),
      dryRun: z6.boolean().optional().describe("Only show what would change without actually syncing (default: false)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const result = {
          uploaded: [],
          downloaded: [],
          deleted: [],
          skipped: [],
          errors: []
        };
        const direction = params.direction;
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
          `  Errors: ${result.errors.length}`
        ];
        if (result.uploaded.length > 0) lines.push(`
Uploaded:
  ${result.uploaded.join("\n  ")}`);
        if (result.downloaded.length > 0) lines.push(`
Downloaded:
  ${result.downloaded.join("\n  ")}`);
        if (result.deleted.length > 0) lines.push(`
Deleted:
  ${result.deleted.join("\n  ")}`);
        if (result.errors.length > 0) {
          lines.push(`
Errors:
  ${result.errors.map((e) => `${e.path}: ${e.error}`).join("\n  ")}`);
        }
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Sync failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_mirror",
    "Mirror a remote directory to local or vice versa (one-way sync with delete)",
    {
      connection: z6.string().describe("Connection name"),
      localPath: z6.string().describe("Local directory path"),
      remotePath: z6.string().describe("Remote directory path"),
      direction: z6.enum(["local-to-remote", "remote-to-local"]).describe("Mirror direction"),
      dryRun: z6.boolean().optional().describe("Only show what would change (default: false)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const result = {
          uploaded: [],
          downloaded: [],
          deleted: [],
          skipped: [],
          errors: []
        };
        await syncDirs(
          client,
          params.localPath,
          params.remotePath,
          params.direction,
          true,
          // deleteExtra = true for mirror
          params.dryRun ?? false,
          result
        );
        const total = result.uploaded.length + result.downloaded.length + result.deleted.length;
        return {
          content: [{
            type: "text",
            text: `Mirror ${params.dryRun ? "(DRY RUN) " : ""}complete: ${total} changes (${result.uploaded.length} uploaded, ${result.downloaded.length} downloaded, ${result.deleted.length} deleted, ${result.errors.length} errors)`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Mirror failed: ${error.message}` }], isError: true };
      }
    }
  );
}
async function uploadDir(client, localDir, remoteDir, overwrite, stats) {
  try {
    await client.mkdir(remoteDir, true);
  } catch {
  }
  const entries = await fs5.readdir(localDir, { withFileTypes: true });
  for (const entry of entries) {
    const localPath = path4.join(localDir, entry.name);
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
        const stat3 = await fs5.stat(localPath);
        await client.upload(localPath, remotePath);
        stats.uploaded++;
        stats.totalBytes += stat3.size;
      } catch {
        stats.errors++;
      }
    }
  }
}
async function downloadDir(client, remoteDir, localDir, overwrite, stats) {
  await fs5.mkdir(localDir, { recursive: true });
  const entries = await client.list(remoteDir);
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    const remotePath = `${remoteDir}/${entry.name}`;
    const localPath = path4.join(localDir, entry.name);
    if (entry.type === "directory") {
      await downloadDir(client, remotePath, localPath, overwrite, stats);
    } else {
      try {
        if (!overwrite) {
          try {
            await fs5.access(localPath);
            stats.skipped++;
            continue;
          } catch {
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
async function syncDirs(client, localDir, remoteDir, direction, deleteExtra, dryRun, result) {
  let localEntries = /* @__PURE__ */ new Map();
  try {
    const entries = await fs5.readdir(localDir, { withFileTypes: true });
    for (const e of entries) {
      const fullPath = path4.join(localDir, e.name);
      const stat3 = await fs5.stat(fullPath);
      localEntries.set(e.name, {
        isDir: e.isDirectory(),
        size: stat3.size,
        mtime: stat3.mtimeMs
      });
    }
  } catch {
    if (direction === "remote-to-local") {
      if (!dryRun) await fs5.mkdir(localDir, { recursive: true });
    }
  }
  let remoteEntries = /* @__PURE__ */ new Map();
  try {
    const entries = await client.list(remoteDir);
    for (const e of entries) {
      if (e.name === "." || e.name === "..") continue;
      remoteEntries.set(e.name, e);
    }
  } catch {
    if (direction === "local-to-remote") {
      if (!dryRun) {
        try {
          await client.mkdir(remoteDir, true);
        } catch {
        }
      }
    }
  }
  if (direction === "local-to-remote" || direction === "bidirectional") {
    for (const [name, local] of localEntries) {
      const remotePath = `${remoteDir}/${name}`;
      const localPath = path4.join(localDir, name);
      if (local.isDir) {
        await syncDirs(client, localPath, remotePath, direction, deleteExtra, dryRun, result);
      } else {
        const remote = remoteEntries.get(name);
        if (!remote || remote.size !== local.size) {
          if (!dryRun) {
            try {
              await client.upload(localPath, remotePath);
            } catch (err) {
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
  if (direction === "remote-to-local" || direction === "bidirectional") {
    for (const [name, remote] of remoteEntries) {
      const remotePath = `${remoteDir}/${name}`;
      const localPath = path4.join(localDir, name);
      if (remote.type === "directory") {
        await syncDirs(client, localPath, remotePath, direction, deleteExtra, dryRun, result);
      } else {
        const local = localEntries.get(name);
        if (!local || local.size !== remote.size) {
          if (direction === "bidirectional" && result.uploaded.includes(remotePath)) continue;
          if (!dryRun) {
            try {
              await client.download(remotePath, localPath);
            } catch (err) {
              result.errors.push({ path: localPath, error: err.message });
              continue;
            }
          }
          result.downloaded.push(localPath);
        }
      }
    }
  }
  if (deleteExtra) {
    if (direction === "local-to-remote") {
      for (const [name] of remoteEntries) {
        if (!localEntries.has(name)) {
          const remotePath = `${remoteDir}/${name}`;
          if (!dryRun) {
            try {
              const re = remoteEntries.get(name);
              if (re.type === "directory") await client.rmdir(remotePath, true);
              else await client.delete(remotePath);
            } catch (err) {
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
          const localPath = path4.join(localDir, name);
          if (!dryRun) {
            try {
              const stat3 = await fs5.stat(localPath);
              if (stat3.isDirectory()) await fs5.rm(localPath, { recursive: true });
              else await fs5.unlink(localPath);
            } catch (err) {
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

// src/tools/permissions.ts
import { z as z7 } from "zod";
function registerPermissionTools(server, manager) {
  server.tool(
    "ftp_chmod",
    "Change file or directory permissions (e.g., 755, 644)",
    {
      connection: z7.string().describe("Connection name"),
      path: z7.string().describe("Remote file or directory path"),
      mode: z7.string().describe("Permission mode in octal format (e.g., '755', '644')"),
      recursive: z7.boolean().optional().describe("Apply recursively to directory contents (default: false)")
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
            text: `chmod ${params.mode} ${params.recursive ? "-R " : ""}${params.path}`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `chmod failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_chown",
    "Change file ownership (SFTP only)",
    {
      connection: z7.string().describe("Connection name"),
      path: z7.string().describe("Remote file or directory path"),
      uid: z7.number().describe("New owner user ID"),
      gid: z7.number().describe("New owner group ID")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        if (client instanceof SftpClientWrapper) {
          await client.chown(params.path, params.uid, params.gid);
          return {
            content: [{
              type: "text",
              text: `chown ${params.uid}:${params.gid} ${params.path}`
            }]
          };
        }
        const ftpClient = client;
        if (ftpClient.getRawClient) {
          const raw = ftpClient.getRawClient();
          await raw.send(`SITE CHOWN ${params.uid}:${params.gid} ${params.path}`);
          return {
            content: [{
              type: "text",
              text: `chown ${params.uid}:${params.gid} ${params.path}`
            }]
          };
        }
        return {
          content: [{ type: "text", text: "chown is only fully supported over SFTP." }],
          isError: true
        };
      } catch (error) {
        return { content: [{ type: "text", text: `chown failed: ${error.message}` }], isError: true };
      }
    }
  );
}
async function chmodRecursive(client, dirPath, mode) {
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

// src/tools/search.ts
import { z as z8 } from "zod";
import * as crypto2 from "crypto";
import * as fs6 from "fs/promises";
import * as path5 from "path";
function registerSearchTools(server, manager) {
  server.tool(
    "ftp_find",
    "Search for files by name pattern (glob) recursively on the remote server",
    {
      connection: z8.string().describe("Connection name"),
      path: z8.string().optional().describe("Starting directory (defaults to cwd)"),
      pattern: z8.string().describe("Glob pattern to match file names (e.g., '*.txt', 'data_*')"),
      type: z8.enum(["file", "directory", "all"]).optional().describe("Filter by type (default: all)"),
      maxResults: z8.number().optional().describe("Maximum number of results (default: 100)"),
      maxDepth: z8.number().optional().describe("Maximum search depth (default: 10)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const startPath = params.path || await client.pwd();
        const maxResults = params.maxResults ?? 100;
        const maxDepth = params.maxDepth ?? 10;
        const results = [];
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
            text: `Found ${results.length} match${results.length > 1 ? "es" : ""}:
${results.join("\n")}`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Find failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_grep",
    "Search for text content within remote files (downloads and searches each file)",
    {
      connection: z8.string().describe("Connection name"),
      path: z8.string().optional().describe("Starting directory (defaults to cwd)"),
      pattern: z8.string().describe("Text or regex pattern to search for within files"),
      filePattern: z8.string().optional().describe("Glob pattern to filter which files to search (e.g., '*.txt')"),
      maxFiles: z8.number().optional().describe("Maximum files to search (default: 50)"),
      maxDepth: z8.number().optional().describe("Maximum search depth (default: 5)"),
      caseSensitive: z8.boolean().optional().describe("Case-sensitive search (default: false)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const startPath = params.path || await client.pwd();
        const maxFiles = params.maxFiles ?? 50;
        const regex = new RegExp(params.pattern, params.caseSensitive ? "" : "i");
        const files = [];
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
        const matches = [];
        for (const filePath of files) {
          try {
            const content = await client.readFile(filePath);
            const lines2 = content.split("\n");
            for (let i = 0; i < lines2.length; i++) {
              if (regex.test(lines2[i])) {
                matches.push({
                  file: filePath,
                  line: i + 1,
                  text: lines2[i].trim().substring(0, 200)
                });
              }
            }
          } catch {
          }
        }
        if (matches.length === 0) {
          return { content: [{ type: "text", text: `No matches found for "${params.pattern}" in ${files.length} files.` }] };
        }
        const lines = matches.map((m) => `${m.file}:${m.line}: ${m.text}`);
        return {
          content: [{
            type: "text",
            text: `Found ${matches.length} match${matches.length > 1 ? "es" : ""} in ${files.length} files:
${lines.join("\n")}`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Grep failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_compare",
    "Compare local and remote directories to find differences",
    {
      connection: z8.string().describe("Connection name"),
      localPath: z8.string().describe("Local directory path"),
      remotePath: z8.string().describe("Remote directory path"),
      recursive: z8.boolean().optional().describe("Compare recursively (default: true)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const recursive = params.recursive ?? true;
        const result = {
          localOnly: [],
          remoteOnly: [],
          different: [],
          same: []
        };
        await compareDirs(client, params.localPath, params.remotePath, recursive, result, "");
        const lines = [
          `Comparison: ${params.localPath} <-> ${params.remotePath}`,
          `  Same: ${result.same.length}`,
          `  Different size: ${result.different.length}`,
          `  Local only: ${result.localOnly.length}`,
          `  Remote only: ${result.remoteOnly.length}`
        ];
        if (result.different.length > 0) lines.push(`
Different:
  ${result.different.join("\n  ")}`);
        if (result.localOnly.length > 0) lines.push(`
Local only:
  ${result.localOnly.join("\n  ")}`);
        if (result.remoteOnly.length > 0) lines.push(`
Remote only:
  ${result.remoteOnly.join("\n  ")}`);
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error) {
        return { content: [{ type: "text", text: `Compare failed: ${error.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ftp_checksum",
    "Calculate checksum of a remote file for integrity verification",
    {
      connection: z8.string().describe("Connection name"),
      path: z8.string().describe("Remote file path"),
      algorithm: z8.enum(["md5", "sha1", "sha256"]).optional().describe("Hash algorithm (default: md5)")
    },
    async (params) => {
      try {
        const client = await manager.ensureConnected(params.connection);
        const algorithm = params.algorithm || "md5";
        const content = await client.readFile(params.path);
        const hash = crypto2.createHash(algorithm).update(content).digest("hex");
        return {
          content: [{
            type: "text",
            text: `${algorithm.toUpperCase()}: ${hash}
File: ${params.path}`
          }]
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Checksum failed: ${error.message}` }], isError: true };
      }
    }
  );
}
async function findFiles(client, dirPath, pattern, type, maxResults, maxDepth, depth, results) {
  if (depth >= maxDepth || results.length >= maxResults) return;
  let entries;
  try {
    entries = await client.list(dirPath);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    if (results.length >= maxResults) return;
    const fullPath = dirPath.endsWith("/") ? `${dirPath}${entry.name}` : `${dirPath}/${entry.name}`;
    const matchType = type === "all" || type === "file" && entry.type === "file" || type === "directory" && entry.type === "directory";
    if (matchType && matchesPattern(entry.name, pattern)) {
      results.push(fullPath);
    }
    if (entry.type === "directory") {
      await findFiles(client, fullPath, pattern, type, maxResults, maxDepth, depth + 1, results);
    }
  }
}
async function compareDirs(client, localDir, remoteDir, recursive, result, prefix) {
  const localFiles = /* @__PURE__ */ new Map();
  const remoteFiles = /* @__PURE__ */ new Map();
  try {
    const entries = await fs6.readdir(localDir, { withFileTypes: true });
    for (const e of entries) {
      const stat3 = await fs6.stat(path5.join(localDir, e.name));
      localFiles.set(e.name, { isDir: e.isDirectory(), size: stat3.size });
    }
  } catch {
  }
  try {
    const entries = await client.list(remoteDir);
    for (const e of entries) {
      if (e.name === "." || e.name === "..") continue;
      remoteFiles.set(e.name, { isDir: e.type === "directory", size: e.size });
    }
  } catch {
  }
  const allNames = /* @__PURE__ */ new Set([...localFiles.keys(), ...remoteFiles.keys()]);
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
          path5.join(localDir, name),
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

// src/server.ts
function createServer() {
  const server = new McpServer({
    name: "ftp-mcp",
    version: "1.0.0",
    capabilities: {
      tools: {}
    }
  });
  const manager = new ConnectionManager();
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

// src/index.ts
var origWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...args) => {
  const str = typeof chunk === "string" ? chunk : chunk.toString();
  if (str.trimStart().startsWith("{") || str.trimStart().startsWith("[")) {
    return origWrite(chunk, ...args);
  }
  return process.stderr.write(chunk, ...args);
};
async function main() {
  const { server, manager } = createServer();
  const transport = new StdioServerTransport();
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
//# sourceMappingURL=index.js.map