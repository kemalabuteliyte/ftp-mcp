export type Protocol = "ftp" | "ftps" | "sftp";

export type TransferMode = "binary" | "ascii" | "auto";

export type SyncDirection = "local-to-remote" | "remote-to-local" | "bidirectional";

export interface SiteConfig {
  name: string;
  host: string;
  port: number;
  protocol: Protocol;
  username: string;
  password?: string;
  privateKeyPath?: string;
  passphrase?: string;
  remotePath?: string;
  transferMode?: TransferMode;
  tlsOptions?: {
    rejectUnauthorized?: boolean;
    minVersion?: string;
  };
}

export interface ConnectionState {
  name: string;
  config: Omit<SiteConfig, "password" | "passphrase">;
  connected: boolean;
  cwd: string;
  lastActivity: number;
}

export interface FileEntry {
  name: string;
  type: "file" | "directory" | "symlink" | "unknown";
  size: number;
  modifiedDate: string;
  permissions?: string;
  owner?: string;
  group?: string;
}

export interface TransferProgress {
  file: string;
  bytesTransferred: number;
  totalBytes?: number;
  percentage?: number;
}

export interface SyncResult {
  uploaded: string[];
  downloaded: string[];
  deleted: string[];
  skipped: string[];
  errors: Array<{ path: string; error: string }>;
}

export interface CompareResult {
  localOnly: string[];
  remoteOnly: string[];
  different: string[];
  same: string[];
}

export interface IFtpClient {
  connect(config: SiteConfig): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  pwd(): Promise<string>;
  cd(path: string): Promise<void>;
  list(path?: string): Promise<FileEntry[]>;
  upload(localPath: string, remotePath: string, mode?: TransferMode): Promise<void>;
  download(remotePath: string, localPath: string): Promise<void>;
  delete(remotePath: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  mkdir(path: string, recursive?: boolean): Promise<void>;
  rmdir(path: string, recursive?: boolean): Promise<void>;
  stat(path: string): Promise<FileEntry>;
  exists(path: string): Promise<boolean>;
  chmod(path: string, mode: string | number): Promise<void>;
  readFile(remotePath: string): Promise<string>;
  writeFile(remotePath: string, content: string): Promise<void>;
  appendFile(remotePath: string, content: string): Promise<void>;
}
