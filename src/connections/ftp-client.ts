import * as ftp from "basic-ftp";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Readable, Writable } from "node:stream";
import { IFtpClient, SiteConfig, FileEntry, TransferMode } from "../types.js";
import { detectTransferMode } from "../utils.js";

export class FtpClient implements IFtpClient {
  private client: ftp.Client;
  private _connected = false;

  constructor() {
    this.client = new ftp.Client();
    this.client.ftp.verbose = false;
  }

  async connect(config: SiteConfig): Promise<void> {
    const secure = config.protocol === "ftps";
    await this.client.access({
      host: config.host,
      port: config.port || (secure ? 990 : 21),
      user: config.username,
      password: config.password || "",
      secure,
      secureOptions: secure
        ? {
            rejectUnauthorized: config.tlsOptions?.rejectUnauthorized ?? true,
            minVersion: config.tlsOptions?.minVersion as any,
          }
        : undefined,
    });
    this._connected = true;
  }

  async disconnect(): Promise<void> {
    this.client.close();
    this._connected = false;
  }

  isConnected(): boolean {
    return this._connected && !this.client.closed;
  }

  async pwd(): Promise<string> {
    return this.client.pwd();
  }

  async cd(remotePath: string): Promise<void> {
    await this.client.cd(remotePath);
  }

  async list(remotePath?: string): Promise<FileEntry[]> {
    const items = await this.client.list(remotePath);
    return items.map((item) => ({
      name: item.name,
      type: item.isDirectory
        ? "directory"
        : item.isSymbolicLink
          ? "symlink"
          : item.isFile
            ? "file"
            : "unknown",
      size: item.size,
      modifiedDate: item.rawModifiedAt || item.modifiedAt?.toISOString() || "",
      permissions: item.permissions
        ? `${item.permissions.user}${item.permissions.group}${item.permissions.world}`
        : undefined,
      owner: item.user ? String(item.user) : undefined,
      group: item.group ? String(item.group) : undefined,
    }));
  }

  async upload(
    localPath: string,
    remotePath: string,
    mode: TransferMode = "auto"
  ): Promise<void> {
    const transferType = detectTransferMode(localPath, mode);
    this.client.ftp.dataType = transferType === "ascii" ? "ascii" : undefined as any;
    await this.client.uploadFrom(localPath, remotePath);
  }

  async download(remotePath: string, localPath: string): Promise<void> {
    const dir = path.dirname(localPath);
    await fs.mkdir(dir, { recursive: true });
    await this.client.downloadTo(localPath, remotePath);
  }

  async delete(remotePath: string): Promise<void> {
    await this.client.remove(remotePath);
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.client.rename(oldPath, newPath);
  }

  async mkdir(remotePath: string, recursive = false): Promise<void> {
    if (recursive) {
      await this.client.ensureDir(remotePath);
      // ensureDir changes cwd, go back to root
      await this.client.cd("/");
    } else {
      await this.client.send(`MKD ${remotePath}`);
    }
  }

  async rmdir(remotePath: string, recursive = false): Promise<void> {
    if (recursive) {
      await this.client.removeDir(remotePath);
    } else {
      await this.client.send(`RMD ${remotePath}`);
    }
  }

  async stat(remotePath: string): Promise<FileEntry> {
    const dir = path.posix.dirname(remotePath);
    const name = path.posix.basename(remotePath);
    const items = await this.list(dir);
    const item = items.find((i) => i.name === name);
    if (!item) throw new Error(`Not found: ${remotePath}`);
    return item;
  }

  async exists(remotePath: string): Promise<boolean> {
    try {
      await this.stat(remotePath);
      return true;
    } catch {
      return false;
    }
  }

  async chmod(remotePath: string, mode: string | number): Promise<void> {
    const octal = typeof mode === "number" ? mode.toString(8) : mode;
    await this.client.send(`SITE CHMOD ${octal} ${remotePath}`);
  }

  async readFile(remotePath: string): Promise<string> {
    const chunks: Buffer[] = [];
    const writable = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.from(chunk));
        callback();
      },
    });
    await this.client.downloadTo(writable, remotePath);
    return Buffer.concat(chunks).toString("utf-8");
  }

  async writeFile(remotePath: string, content: string): Promise<void> {
    const readable = Readable.from(Buffer.from(content, "utf-8"));
    await this.client.uploadFrom(readable, remotePath);
  }

  async appendFile(remotePath: string, content: string): Promise<void> {
    const readable = Readable.from(Buffer.from(content, "utf-8"));
    await this.client.appendFrom(readable, remotePath);
  }

  getRawClient(): ftp.Client {
    return this.client;
  }
}
