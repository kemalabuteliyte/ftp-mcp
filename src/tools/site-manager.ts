import { z } from "zod";
import * as fs from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SiteConfig } from "../types.js";
import { SITES_DIR, SITES_FILE } from "../utils.js";

export async function loadSites(): Promise<SiteConfig[]> {
  try {
    const data = await fs.readFile(SITES_FILE, "utf-8");
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveSites(sites: SiteConfig[]): Promise<void> {
  await fs.mkdir(SITES_DIR, { recursive: true });
  await fs.writeFile(SITES_FILE, JSON.stringify(sites, null, 2), { mode: 0o600 });
}

export function registerSiteManagerTools(server: McpServer) {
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
      remotePath: z.string().optional().describe("Default remote directory"),
    },
    async (params) => {
      try {
        const sites = await loadSites();
        const existing = sites.findIndex((s) => s.name === params.name);

        const site: SiteConfig = {
          name: params.name,
          host: params.host,
          port: params.port || (params.protocol === "sftp" ? 22 : params.protocol === "ftps" ? 990 : 21),
          protocol: params.protocol,
          username: params.username,
          password: params.password,
          privateKeyPath: params.privateKeyPath,
          passphrase: params.passphrase,
          remotePath: params.remotePath,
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
            text: `Site "${params.name}" ${existing >= 0 ? "updated" : "added"} successfully.`,
          }],
        };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ftp_remove_site",
    "Remove a saved site from the site manager",
    {
      name: z.string().describe("Site name to remove"),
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
      } catch (error: any) {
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
          (s) =>
            `${s.name}: ${s.protocol.toUpperCase()} ${s.username}@${s.host}:${s.port}` +
            (s.remotePath ? ` (${s.remotePath})` : "")
        );
        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (error: any) {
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
      remotePath: z.string().optional(),
    },
    async (params) => {
      try {
        const sites = await loadSites();
        const idx = sites.findIndex((s) => s.name === params.name);
        if (idx < 0) {
          return { content: [{ type: "text", text: `Site "${params.name}" not found.` }] };
        }

        const site = sites[idx];
        if (params.host !== undefined) site.host = params.host;
        if (params.port !== undefined) site.port = params.port;
        if (params.protocol !== undefined) site.protocol = params.protocol;
        if (params.username !== undefined) site.username = params.username;
        if (params.password !== undefined) site.password = params.password;
        if (params.privateKeyPath !== undefined) site.privateKeyPath = params.privateKeyPath;
        if (params.passphrase !== undefined) site.passphrase = params.passphrase;
        if (params.remotePath !== undefined) site.remotePath = params.remotePath;

        await saveSites(sites);
        return { content: [{ type: "text", text: `Site "${params.name}" updated.` }] };
      } catch (error: any) {
        return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
      }
    }
  );
}
