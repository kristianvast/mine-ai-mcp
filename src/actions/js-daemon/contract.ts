import { z } from "zod";
import { actionResultSchema } from "../action.js";
import { DEBUG_CODE_MAX_CHARS } from "../debug-execute-javascript/contract.js";

export const DAEMON_START = "daemon_start" as const;
export const DAEMON_STOP = "daemon_stop" as const;
export const DAEMON_LIST = "daemon_list" as const;

export const MAX_RUNNING_DAEMONS = 8;
export const DAEMON_LOG_LINES = 40;

export const DAEMON_START_DESCRIPTION =
  `Start a background JavaScript daemon that keeps running between turns until it returns, throws, is stopped, or the bot disconnects. Scope: bot, Vec3, console, args, lib, sleep, and act. Prefer \`await act(toolName, input)\` for typed host actions such as collect_block and navigate. Use the tool's normal arguments (rationale optional; no MCP wait or submission fields). Check \`reply.output.result.status\` when \`reply.state === "settled"\`, or \`reply.code\` on refusal (for example ACTION_BUSY). Each foreground act holds the body only for that action and can be interrupted by survival reflexes; raw bot calls do not arbitrate ownership. Give exactly one of code or script (a saved script name). Loop with \`while (true) { ...; await sleep(ms); }\`. At most ${MAX_RUNNING_DAEMONS} run at once; read their console with daemon_list.`;
export const DAEMON_STOP_DESCRIPTION =
  "Request that a background daemon stop by name. This cancels its in-flight act call, if any, and prevents further bot calls or sleeps. Check daemon_list for the terminal status after cleanup.";
export const DAEMON_LIST_DESCRIPTION =
  "List background daemons, running and recently ended, with their status, return value or error, and their latest console lines.";

const daemonNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/)
  .describe("A short name for the daemon: letters, digits, _ or -.");

export const daemonStartInputSchema = z.strictObject({
  name: daemonNameSchema,
  code: z
    .string()
    .trim()
    .min(1)
    .max(DEBUG_CODE_MAX_CHARS)
    .optional()
    .describe("Async JavaScript function body to run in the background."),
  script: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*(\.js)?$/)
    .optional()
    .describe("Name of a saved script (own scripts first, then shared) to run in the background instead of code."),
  args: z.unknown().optional().describe("Any JSON value, passed to the program as `args`."),
});

export const daemonStopInputSchema = z.strictObject({ name: daemonNameSchema });
export const daemonListInputSchema = z.strictObject({});

export const daemonSnapshotSchema = z.strictObject({
  name: z.string(),
  source: z.string(),
  status: z.enum(["running", "finished", "failed", "stopped"]),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  value: z.string().nullable(),
  error: z.string().nullable(),
  logs: z.array(z.string()).max(DAEMON_LOG_LINES),
});

export const daemonResultSchema = actionResultSchema({ daemons: z.array(daemonSnapshotSchema) });

export type DaemonStartRequest = z.output<typeof daemonStartInputSchema>;
export type DaemonSnapshot = z.output<typeof daemonSnapshotSchema>;
export type DaemonResult = z.output<typeof daemonResultSchema>;

export function parseDaemonStartRequest(input: unknown): DaemonStartRequest {
  const request = daemonStartInputSchema.parse(input ?? {});
  if ((request.code === undefined) === (request.script === undefined)) {
    throw new Error("Give exactly one of code or script.");
  }
  return request;
}
