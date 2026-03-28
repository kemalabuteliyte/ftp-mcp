---
name: ftp-mcp
description: Use this skill when the user wants to connect to, browse, upload to, download from, manage, or automate operations on a remote FTP, FTPS, or SFTP server. Triggers include: "connect to FTP", "upload files to server", "download from SFTP", "list remote files", "sync local to server", "chmod on server", "find files on remote", "compare local vs remote", "deploy to server", "manage site manager".
version: 1.0.0
---

# FTP/FTPS/SFTP Operations

You have access to 36 FTP/SFTP tools via the `ftp-mcp` MCP server. Use them to fully replace FileZilla for any remote file server operation.

## Connection Lifecycle

Always connect first, then operate, then optionally disconnect:

```
ftp_connect → [operations] → ftp_disconnect
```

Named connections allow multiple simultaneous servers:
- `connection` parameter identifies which server to operate on
- Use descriptive names: `"prod"`, `"staging"`, `"backup"`

## Tool Groups

### Connect
- `ftp_connect(name, host, protocol, username, password/privateKeyPath, port?, remotePath?)`
- `ftp_connect(name, site: "saved-name")` — use saved site manager profile
- `ftp_disconnect(name)`
- `ftp_list_connections()` — see all active sessions
- `ftp_connection_info(name)`

### Site Manager (saved profiles)
- `ftp_add_site(name, host, protocol, username, ...)` — save for reuse
- `ftp_list_sites()`, `ftp_edit_site(name, ...)`, `ftp_remove_site(name)`

### Navigate
- `ftp_pwd(connection)`, `ftp_cd(connection, path)`
- `ftp_list(connection, path?, showHidden?)` — detailed listing
- `ftp_tree(connection, path?, maxDepth?)` — recursive tree

### File Operations
- `ftp_upload(connection, localPath, remotePath, mode?)` — mode: binary/ascii/auto
- `ftp_download(connection, remotePath, localPath)`
- `ftp_delete(connection, path)`
- `ftp_rename(connection, oldPath, newPath)`
- `ftp_move(connection, sourcePath, destPath)`
- `ftp_copy(connection, sourcePath, destPath)`
- `ftp_read(connection, path)` — read text file content directly
- `ftp_write(connection, path, content)` — write content to remote file
- `ftp_append(connection, path, content)`
- `ftp_stat(connection, path)` — size, date, permissions
- `ftp_exists(connection, path)`

### Directory Operations
- `ftp_mkdir(connection, path, recursive?)`
- `ftp_rmdir(connection, path, recursive?)`
- `ftp_dir_size(connection, path)`

### Bulk Transfer & Sync
- `ftp_upload_directory(connection, localPath, remotePath, overwrite?)`
- `ftp_download_directory(connection, remotePath, localPath, overwrite?)`
- `ftp_sync(connection, localPath, remotePath, direction, deleteExtra?, dryRun?)`
  - direction: `"local-to-remote"` | `"remote-to-local"` | `"bidirectional"`
- `ftp_mirror(connection, localPath, remotePath, direction, dryRun?)`

### Permissions
- `ftp_chmod(connection, path, mode, recursive?)` — e.g. mode: `"755"`
- `ftp_chown(connection, path, uid, gid)` — SFTP only

### Search & Compare
- `ftp_find(connection, path?, pattern, type?, maxResults?, maxDepth?)`
- `ftp_grep(connection, path?, pattern, filePattern?, caseSensitive?)`
- `ftp_compare(connection, localPath, remotePath, recursive?)`
- `ftp_checksum(connection, path, algorithm?)` — md5/sha1/sha256

## Common Workflows

### Deploy a website
```
ftp_connect(name:"deploy", host:"example.com", protocol:"sftp", username:"deploy", privateKeyPath:"~/.ssh/id_rsa")
ftp_sync(connection:"deploy", localPath:"./dist", remotePath:"/var/www/html", direction:"local-to-remote", deleteExtra:true)
ftp_disconnect(name:"deploy")
```

### Edit a remote config file
```
ftp_connect(name:"server", ...)
ftp_read(connection:"server", path:"/etc/nginx/nginx.conf")
// make changes
ftp_write(connection:"server", path:"/etc/nginx/nginx.conf", content:"...")
```

### Bulk chmod after upload
```
ftp_chmod(connection:"server", path:"/var/www/html", mode:"755", recursive:true)
```

### Find & grep on server
```
ftp_find(connection:"server", path:"/var/www", pattern:"*.log", type:"file")
ftp_grep(connection:"server", path:"/var/log", pattern:"ERROR", filePattern:"*.log")
```

## Protocol Notes
- **FTP**: Plain FTP, port 21. Use only on trusted/local networks.
- **FTPS**: FTP over TLS, port 990. Set `rejectUnauthorized:false` for self-signed certs.
- **SFTP**: SSH-based, port 22. Supports `privateKeyPath` for key auth. Most secure.
