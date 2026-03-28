import { FtpClient } from "./ftp-client.js";
import { SftpClientWrapper } from "./sftp-client.js";
import { IFtpClient, SiteConfig, ConnectionState } from "../types.js";
import { DEFAULT_IDLE_TIMEOUT, MAX_CONNECTIONS } from "../utils.js";

interface ManagedConnection {
  client: IFtpClient;
  config: SiteConfig;
  cwd: string;
  lastActivity: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

export class ConnectionManager {
  private connections = new Map<string, ManagedConnection>();
  private idleTimeout: number;

  constructor(idleTimeout = DEFAULT_IDLE_TIMEOUT) {
    this.idleTimeout = idleTimeout;
  }

  async connect(name: string, config: SiteConfig): Promise<void> {
    if (this.connections.size >= MAX_CONNECTIONS && !this.connections.has(name)) {
      throw new Error(
        `Maximum connections (${MAX_CONNECTIONS}) reached. Disconnect one first.`
      );
    }

    // Disconnect existing connection with the same name
    if (this.connections.has(name)) {
      await this.disconnect(name);
    }

    const client: IFtpClient =
      config.protocol === "sftp" ? new SftpClientWrapper() : new FtpClient();

    await client.connect(config);
    const cwd = await client.pwd();

    const conn: ManagedConnection = {
      client,
      config,
      cwd,
      lastActivity: Date.now(),
      idleTimer: null,
    };

    this.connections.set(name, conn);
    this.resetIdleTimer(name);
  }

  async disconnect(name: string): Promise<void> {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`No connection named "${name}"`);

    if (conn.idleTimer) clearTimeout(conn.idleTimer);

    try {
      await conn.client.disconnect();
    } catch {
      // Ignore disconnect errors
    }

    this.connections.delete(name);
  }

  async disconnectAll(): Promise<void> {
    const names = [...this.connections.keys()];
    await Promise.allSettled(names.map((n) => this.disconnect(n)));
  }

  getClient(name: string): IFtpClient {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`No connection named "${name}". Connect first.`);

    conn.lastActivity = Date.now();
    this.resetIdleTimer(name);
    return conn.client;
  }

  async ensureConnected(name: string): Promise<IFtpClient> {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`No connection named "${name}". Connect first.`);

    if (!conn.client.isConnected()) {
      // Reconnect
      await conn.client.connect(conn.config);
      try {
        await conn.client.cd(conn.cwd);
      } catch {
        // cwd may no longer exist
      }
    }

    conn.lastActivity = Date.now();
    this.resetIdleTimer(name);
    return conn.client;
  }

  updateCwd(name: string, cwd: string): void {
    const conn = this.connections.get(name);
    if (conn) conn.cwd = cwd;
  }

  listConnections(): ConnectionState[] {
    return [...this.connections.entries()].map(([name, conn]) => ({
      name,
      config: {
        name: conn.config.name,
        host: conn.config.host,
        port: conn.config.port,
        protocol: conn.config.protocol,
        username: conn.config.username,
        remotePath: conn.config.remotePath,
        transferMode: conn.config.transferMode,
      },
      connected: conn.client.isConnected(),
      cwd: conn.cwd,
      lastActivity: conn.lastActivity,
    }));
  }

  getConnectionInfo(name: string): ConnectionState | undefined {
    const conn = this.connections.get(name);
    if (!conn) return undefined;
    return {
      name,
      config: {
        name: conn.config.name,
        host: conn.config.host,
        port: conn.config.port,
        protocol: conn.config.protocol,
        username: conn.config.username,
        remotePath: conn.config.remotePath,
        transferMode: conn.config.transferMode,
      },
      connected: conn.client.isConnected(),
      cwd: conn.cwd,
      lastActivity: conn.lastActivity,
    };
  }

  hasConnection(name: string): boolean {
    return this.connections.has(name);
  }

  private resetIdleTimer(name: string): void {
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
}
