/**
 * The MCP bearer token, kept in its own file in the data dir (`mcp-token`,
 * owner-only 0600) - never in the database, so it is never in a backup or an
 * export. The on/off and allow-writes switches are ordinary settings.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const TOKEN_FILE = "mcp-token";

/** 32 random bytes, URL-safe: fits a header and a shell command unquoted. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

function isToken(v: string): boolean {
  return /^[A-Za-z0-9_-]{32,}$/.test(v);
}

export class McpTokenFile {
  private readonly file: string;
  private token: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, TOKEN_FILE);
    let current = "";
    try {
      if (existsSync(this.file))
        current = readFileSync(this.file, "utf8").trim();
    } catch {
      // Unreadable: replaced below.
    }
    if (isToken(current)) {
      this.token = current;
      this.tighten();
    } else {
      this.token = generateToken();
      this.write();
    }
  }

  get(): string {
    return this.token;
  }

  /** A new token; every client set up with the old one is locked out. */
  regenerate(): string {
    this.token = generateToken();
    this.write();
    return this.token;
  }

  private write(): void {
    writeFileSync(this.file, `${this.token}\n`, { mode: 0o600 });
    this.tighten();
  }

  private tighten(): void {
    try {
      // `mode` only applies when the file is created; tighten an older one.
      chmodSync(this.file, 0o600);
    } catch {
      // Best effort.
    }
  }
}

/** The copy-paste setup for each MCP client. */
export function mcpSetup(url: string, token: string) {
  return {
    claudeCode: `claude mcp add --transport http --scope local taskbook ${url} --header "Authorization: Bearer ${token}"`,
    codex: [
      `export TASKBOOK_MCP_TOKEN="${token}"`,
      `codex mcp add taskbook --url ${url} --bearer-token-env-var TASKBOOK_MCP_TOKEN`,
    ].join("\n"),
    json: JSON.stringify(
      {
        mcpServers: {
          taskbook: {
            type: "http",
            url,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    ),
  };
}
