import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionManager } from "../connections/manager.js";
import { Protocol, SiteConfig } from "../types.js";
import { loadSites } from "./site-manager.js";

export function registerConnectionTools(server: McpServer, manager: ConnectionManager) {
  server.tool(
    "ftp_connect",
    "Connect to an FTP/FTPS/SFTP server using credentials or a saved site name",
    {
      name: z.string().describe("Connection name (identifier for this session)"),
      host: z.string().optional().describe("Server hostname or IP"),
      port: z.number().optional().describe("Server port (default: 21 for FTP, 990 for FTPS, 22 for SFTP)"),
      protocol: z.enum(["ftp", "ftps", "sftp"]).optional().describe("Protocol to use"),
      username: z.string().optional().describe("Username"),
      password: z.string().optional().describe("Password"),
      privateKeyPath: z.string().optional().describe("Path to SSH private key (SFTP)"),
      passphrase: z.string().optional().describe("Private key passphrase"),
      remotePath: z.string().optional().describe("Initial remote directory"),
      site: z.string().optional().describe("Saved site name from site manager (overrides other params)"),
      rejectUnauthorized: z.boolean().optional().describe("Verify TLS certificate (FTPS, default: true)"),
    },
    async (params) => {
      try {
        let config: SiteConfig;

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
            protocol: (params.protocol || "ftp") as Protocol,
            username: params.username || "anonymous",
            password: params.password,
            privateKeyPath: params.privateKeyPath,
            passphrase: params.passphrase,
            remotePath: params.remotePath,
            tlsOptions: params.rejectUnauthorized !== undefined
              ? { rejectUnauthorized: params.rejectUnauthorized }
              : undefined,
          };
        }

        await manager.connect(params.name, config);
        const info = manager.getConnectionInfo(params.name);

        return {
          content: [{
            type: "text",
            text: `Connected to ${config.host}:${config.port} via ${config.protocol.toUpperCase()}\nConnection name: ${params.name}\nWorking directory: ${info?.cwd || "/"}`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Connection failed: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_disconnect",
    "Disconnect a named connection",
    {
      name: z.string().describe("Connection name to disconnect"),
    },
    async (params) => {
      try {
        await manager.disconnect(params.name);
        return { content: [{ type: "text", text: `Disconnected "${params.name}"` }] };
      } catch (error: any) {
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
        (c) =>
          `${c.name}: ${c.config.protocol.toUpperCase()} ${c.config.host}:${c.config.port} | ` +
          `Connected: ${c.connected} | CWD: ${c.cwd} | ` +
          `Last activity: ${new Date(c.lastActivity).toISOString()}`
      );
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  server.tool(
    "ftp_connection_info",
    "Get detailed info about a specific connection",
    {
      name: z.string().describe("Connection name"),
    },
    async (params) => {
      const info = manager.getConnectionInfo(params.name);
      if (!info) {
        return { content: [{ type: "text", text: `No connection named "${params.name}"` }], isError: true };
      }
      return {
        content: [{
          type: "text",
          text: JSON.stringify(info, null, 2),
        }],
      };
    }
  );
}

function getDefaultPort(protocol: string): number {
  switch (protocol) {
    case "ftps": return 990;
    case "sftp": return 22;
    default: return 21;
  }
}
