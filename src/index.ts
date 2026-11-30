#!/usr/bin/env node
/**
 * bunq Partner API — MCP Server
 *
 * Implements the Model Context Protocol (MCP) over stdio so Claude Desktop
 * and any MCP-compatible client can drive the full bunq Partner onboarding
 * flow conversationally.
 *
 * Usage:
 *   BUNQ_API_KEY=<key> BUNQ_ENV=sandbox node dist/index.js
 *
 * Required env vars:
 *   BUNQ_API_KEY   — Your bunq Partner API key
 *   BUNQ_ENV       — "sandbox" (default) or "production"
 *
 * Optional env vars:
 *   BUNQ_PERSIST_STATE — "true" or "false". Keeps keys and sessions in a local file across
 *                        restarts. Default: true for sandbox, false for production.
 *   BUNQ_STATE_FILE    — Path of that file. Default: ~/.bunq-partner-mcp/state-<env>-<key hash>.json
 *   BUNQ_TIMEOUT_MS    — HTTP timeout per call. Default: 30000.
 */

import { createInterface } from "readline";
import { BunqClient, type BunqEnv } from "./bunq-client.ts";
import { createStateStoreFromEnv } from "./state-store.ts";
import { TOOLS } from "./tools.ts";
import { handleTool } from "./handler.ts";
import { INSTRUCTIONS, appendErrorHint } from "./knowledge.ts";
import { ALL_RESOURCE, ResourceNotFoundError, readResource } from "./resources.ts";
import { ALL_PROMPT, PromptArgumentError, getPrompt } from "./prompts.ts";

const ERROR_CODE_RESOURCE_NOT_FOUND = -32002;
const ERROR_CODE_INVALID_PARAMS = -32602;

// ─── Config ───────────────────────────────────────────────────────────────────

const API_KEY = process.env.BUNQ_API_KEY ?? "";
const ENV = (process.env.BUNQ_ENV ?? "sandbox") as BunqEnv;
const TIMEOUT_MS = process.env.BUNQ_TIMEOUT_MS ? Number(process.env.BUNQ_TIMEOUT_MS) : undefined;

if (TIMEOUT_MS === undefined || (Number.isInteger(TIMEOUT_MS) && TIMEOUT_MS > 0)) {
  // Default timeout, or a valid number of milliseconds.
} else {
  process.stderr.write(`Error: BUNQ_TIMEOUT_MS must be a positive whole number of milliseconds, got "${process.env.BUNQ_TIMEOUT_MS}".\n`);
  process.exit(1);
}
const ENVS_SUPPORTED: BunqEnv[] = ["sandbox", "production"];

if (ENVS_SUPPORTED.includes(ENV)) {
  // Supported environment.
} else {
  process.stderr.write(`Error: BUNQ_ENV must be "sandbox" or "production", got "${ENV}".\n`);
  process.exit(1);
}

if (!API_KEY) {
  process.stderr.write(
    "Error: BUNQ_API_KEY environment variable is required.\n" +
    "Usage: BUNQ_API_KEY=<key> BUNQ_ENV=sandbox node dist/index.js\n"
  );
  process.exit(1);
}

// ─── MCP message types ────────────────────────────────────────────────────────

interface McpRequest {
  jsonrpc: "2.0";
  id: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface McpResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

// ─── Response helpers ─────────────────────────────────────────────────────────

function send(msg: McpResponse): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function ok(id: string | number | null, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function err(id: string | number | null, code: number, message: string, data?: unknown): void {
  send({ jsonrpc: "2.0", id, error: { code, message, data } });
}

// ─── Client (session is created on the first call) ───────────────────────────

const client = new BunqClient(API_KEY, ENV, {
  stateStore: createStateStoreFromEnv(process.env, ENV, API_KEY),
  timeoutMs: TIMEOUT_MS,
});

// ─── Method handlers ──────────────────────────────────────────────────────────

async function dispatch(req: McpRequest): Promise<void> {
  const { id, method, params = {} } = req;

  try {
    switch (method) {
      // ── Lifecycle ───────────────────────────────────────────────────────────
      case "initialize": {
        ok(id, {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {}, resources: {}, prompts: {} },
          serverInfo: {
            name: "bunq-partner-mcp",
            version: "1.0.0",
          },
          instructions: INSTRUCTIONS,
        });
        break;
      }

      case "ping": {
        ok(id, {});
        break;
      }

      case "notifications/initialized":
      case "$/cancelRequest":
        // Notifications — no response needed
        break;

      // ── Tool discovery ──────────────────────────────────────────────────────
      case "tools/list": {
        ok(id, { tools: TOOLS });
        break;
      }

      // ── Tool execution ──────────────────────────────────────────────────────
      case "tools/call": {
        const toolName = params.name as string;
        const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;

        process.stderr.write(`[bunq-mcp] Tool call: ${toolName}\n`);

        try {
          const result = await handleTool(toolName, toolArgs, client);
          ok(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(result, null, 2),
              },
            ],
          });
        } catch (toolErr) {
          const msg = appendErrorHint(toolErr instanceof Error ? toolErr.message : String(toolErr));
          process.stderr.write(`[bunq-mcp] Tool error: ${msg}\n`);
          ok(id, {
            content: [{ type: "text", text: `Error: ${msg}` }],
            isError: true,
          });
        }
        break;
      }

      // ── Prompts ─────────────────────────────────────────────────────────────
      case "prompts/list": {
        ok(id, { prompts: ALL_PROMPT });
        break;
      }

      case "prompts/get": {
        try {
          ok(id, getPrompt(String(params.name), (params.arguments ?? {}) as Record<string, unknown>));
        } catch (promptErr) {
          if (promptErr instanceof PromptArgumentError) {
            err(id, ERROR_CODE_INVALID_PARAMS, promptErr.message);
          } else {
            throw promptErr;
          }
        }
        break;
      }

      // ── Resources ───────────────────────────────────────────────────────────
      case "resources/list": {
        ok(id, { resources: ALL_RESOURCE });
        break;
      }

      case "resources/read": {
        try {
          ok(id, { contents: [readResource(String(params.uri))] });
        } catch (readErr) {
          if (readErr instanceof ResourceNotFoundError) {
            err(id, ERROR_CODE_RESOURCE_NOT_FOUND, readErr.message);
          } else {
            throw readErr;
          }
        }
        break;
      }

      default: {
        if (id === undefined || id === null) {
          // A notification has no id, and JSON-RPC forbids a response to it.
        } else {
          err(id, -32601, `Method not found: ${method}`);
        }
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    err(id, -32603, `Internal error: ${msg}`);
  }
}

// ─── Stdio transport ──────────────────────────────────────────────────────────

process.stderr.write(`[bunq-mcp] Starting bunq Partner MCP server (${ENV})\n`);

const rl = createInterface({ input: process.stdin, terminal: false });
const allPending = new Set<Promise<void>>();

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req: McpRequest;
  try {
    req = JSON.parse(trimmed) as McpRequest;
  } catch {
    err(null, -32700, "Parse error: invalid JSON");
    return;
  }

  const pending = dispatch(req).catch((e) => {
    process.stderr.write(`[bunq-mcp] Unhandled: ${e}\n`);
  });
  allPending.add(pending);
  pending.finally(() => allPending.delete(pending));
});

rl.on("close", async () => {
  process.stderr.write("[bunq-mcp] stdin closed, finishing open requests\n");
  await Promise.allSettled([...allPending]);
  process.stdout.write("", () => process.exit(0));
});

process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));
