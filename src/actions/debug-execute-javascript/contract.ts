import { z } from "zod";
import { actionResultSchema } from "../action.js";

export const DEBUG_EXECUTE_JAVASCRIPT = "debug_execute_javascript" as const;

export const DEBUG_EXECUTE_JAVASCRIPT_DESCRIPTION =
  "Run your own JavaScript: execute an async JavaScript function body inside this MCP host with the live Mineflayer bot, Vec3, and a captured console in scope. Use it whenever a program does the job better than the standard actions: scripted builds, automation, measurement, new behaviours. Also in scope: `await lib(name, args)` runs a saved script (an async function body in the bot's own or the shared scripts folder, which receives the same scope plus `args`), `lib.list()` names the saved scripts with their leading comment, and `await sleep(ms)` waits but ends at once when the program is stopped. `act(name, input)` returns a refusal here because the debug script already owns the foreground; use daemon_start to run typed host actions from code. Use return to expose a value. The program is stopped at its next bot call when it is cancelled or runs past timeout_ms, and any dig it started is stopped.";

export const DEBUG_CODE_MAX_CHARS = 32_768;
export const DEBUG_RENDERED_VALUE_MAX_CHARS = 32_768;
export const DEBUG_LOG_MAX_LINES = 100;
export const DEBUG_LOG_MAX_CHARS = 32_768;
/** Long enough to script a whole build; short enough that a runaway loop cannot hold the body for good. */
export const DEBUG_DEFAULT_TIMEOUT_MS = 120_000;
export const DEBUG_MAX_TIMEOUT_MS = 1_800_000;

export const debugExecuteJavaScriptInputSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .min(1)
    .max(DEBUG_CODE_MAX_CHARS)
    .describe(
      "Async JavaScript function body. The live `bot`, Vec3 constructor, captured `console`, `lib` and `sleep` are in scope; top-level await is supported. Use `return` to expose a value.",
    ),
  timeout_ms: z
    .number()
    .int()
    .min(1_000)
    .max(DEBUG_MAX_TIMEOUT_MS)
    .default(DEBUG_DEFAULT_TIMEOUT_MS)
    .describe("How long the program may run before it is stopped."),
});

export const debugExecutionEvidenceSchema = z.strictObject({
  value: z.string().max(DEBUG_RENDERED_VALUE_MAX_CHARS),
  logs: z.array(z.string()).max(DEBUG_LOG_MAX_LINES),
});

export const debugExecuteJavaScriptResultSchema = actionResultSchema({
  execution: debugExecutionEvidenceSchema,
});

export type DebugExecuteJavaScriptRequest = z.output<typeof debugExecuteJavaScriptInputSchema>;
export type DebugExecuteJavaScriptResult = z.output<typeof debugExecuteJavaScriptResultSchema>;
