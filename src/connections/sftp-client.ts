import SftpClient from "ssh2-sftp-client";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { IFtpClient, SiteConfig, FileEntry, TransferMode } from "../types.js";

export class SftpClientWrapper implements IFtpClient {
  private client: SftpClient;
  private _connected = false;
  private _cwd = "/";

  constructor() {
    this.client = new SftpClient();
  }

  async connect(config: SiteConfig): Promise<void> {
    const connectOpts: any = {
      host: config.host,
      port: config.port || 22,
      username: config.username,
    };

    if (config.privateKeyPath) {
      connectOpts.privateKey = await fs.readFile(config.privateKeyPath, "utf-8");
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

  async disconnect(): Promise<void> {
    await this.client.end();
    this._connected = false;
  }

  isConnected(): boolean {
    return this._connected;
  }

  async pwd(): Promise<string> {
    return this._cwd;
  }

  async cd(remotePath: string): Promise<void> {
    const target = this.resolve(remotePath);
    const stat = await this.client.stat(target);
    if (!stat.isDirectory) {
      throw new Error(`Not a directory: ${target}`);
    }
    this._cwd = target;
  }

  async list(remotePath?: string): Promise<FileEntry[]> {
    const target = remotePath ? this.resolve(remotePath) : this._cwd;
    const items = await this.client.list(target);
    return items.map((item) => ({
      name: item.name,
      type: item.type === "d"
        ? "directory"
        : item.type === "l"
          ? "symlink"
          : item.type === "-"
            ? "file"
            : "unknown",
      size: item.size,
      modifiedDate: new Date(item.modifyTime).toISOString(),
      permissions: item.rights
        ? `${item.rights.user}${item.rights.group}${item.rights.other}`
        : undefined,
      owner: item.owner ? String(item.owner) : undefined,
      group: item.group ? String(item.group) : undefined,
    }));
  }

  async upload(
    localPath: string,
    remotePath: string,
    _mode: TransferMode = "auto"
  ): Promise<void> {
    const target = this.resolve(remotePath);
    await this.client.put(localPath, target);
  }

  async download(remotePath: string, localPath: string): Promise<void> {
    const source = this.resolve(remotePath);
    const dir = path.dirname(localPath);
    await fs.mkdir(dir, { recursive: true });
    await this.client.get(source, localPath);
  }

  async delete(remotePath: string): Promise<void> {
    const target = this.resolve(remotePath);
    await this.client.delete(target);
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.client.rename(this.resolve(oldPath), this.resolve(newPath));
  }

  async mkdir(remotePath: string, recursive = false): Promise<void> {
    const target = this.resolve(remotePath);
    await this.client.mkdir(target, recursive);
  }

  async rmdir(remotePath: string, recursive = false): Promise<void> {
    const target = this.resolve(remotePath);
    if (recursive) {
      await this.client.rmdir(target, true);
    } else {
      await this.client.rmdir(target);
    }
  }

  async stat(remotePath: string): Promise<FileEntry> {
    const target = this.resolve(remotePath);
    const s = await this.client.stat(target);
    return {
      name: path.posix.basename(target),
      type: s.isDirectory ? "directory" : s.isFile ? "file" : "unknown",
      size: s.size,
      modifiedDate: new Date(s.modifyTime).toISOString(),
      permissions: s.mode ? (s.mode & 0o777).toString(8) : undefined,
      owner: s.uid !== undefined ? String(s.uid) : undefined,
      group: s.gid !== undefined ? String(s.gid) : undefined,
    };
  }

  async exists(remotePath: string): Promise<boolean> {
    const target = this.resolve(remotePath);
    const result = await this.client.exists(target);
    return result !== false;
  }

  async chmod(remotePath: string, mode: string | number): Promise<void> {
    const target = this.resolve(remotePath);
    const numMode = typeof mode === "string" ? parseInt(mode, 8) : mode;
    await this.client.chmod(target, numMode);
  }

  async chown(remotePath: string, uid: number, gid: number): Promise<void> {
    const target = this.resolve(remotePath);
    const sftpHandle = (this.client as any).sftp;
    if (sftpHandle && typeof sftpHandle.chown === "function") {
      await new Promise<void>((resolve, reject) => {
        sftpHandle.chown(target, uid, gid, (err: Error | null) => {
          if (err) reject(err);
          else resolve();
        });
      });
    } else {
      throw new Error("chown not supported on this connection");
    }
  }

  async readFile(remotePath: string): Promise<string> {
    const target = this.resolve(remotePath);
    const buffer = await this.client.get(target);
    if (Buffer.isBuffer(buffer)) {
      return buffer.toString("utf-8");
    }
    // It returned a stream - collect it
    const chunks: Buffer[] = [];
    return new Promise((resolve, reject) => {
      (buffer as NodeJS.ReadableStream).on("data", (chunk: Buffer) => chunks.push(chunk));
      (buffer as NodeJS.ReadableStream).on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
      (buffer as NodeJS.ReadableStream).on("error", reject);
    });
  }

  async writeFile(remotePath: string, content: string): Promise<void> {
    const target = this.resolve(remotePath);
    const buffer = Buffer.from(content, "utf-8");
    await this.client.put(buffer, target);
  }

  async appendFile(remotePath: string, content: string): Promise<void> {
    const target = this.resolve(remotePath);
    const existing = await this.readFile(target).catch(() => "");
    await this.writeFile(target, existing + content);
  }

  private resolve(p: string): string {
    if (p.startsWith("/")) return p;
    return path.posix.join(this._cwd, p);
  }

  getRawClient(): SftpClient {
    return this.client;
  }
}
