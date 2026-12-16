import { executionCheckpointSchema } from "../checkpoint-schemas.js";
import type { Bot } from "mineflayer";
import { formatWithOptions, inspect } from "node:util";
import { defineAction } from "../action.js";
import { markdownCodeBlock } from "../markdown.js";
import {
  DEBUG_EXECUTE_JAVASCRIPT,
  DEBUG_EXECUTE_JAVASCRIPT_DESCRIPTION,
  DEBUG_LOG_MAX_CHARS,
  DEBUG_LOG_MAX_LINES,
  DEBUG_RENDERED_VALUE_MAX_CHARS,
  debugExecuteJavaScriptInputSchema,
  debugExecuteJavaScriptResultSchema,
  type DebugExecuteJavaScriptRequest,
  type DebugExecuteJavaScriptResult,
} from "./contract.js";
import { runProgram, untilStopped, type ProgramConsole } from "./program.js";

export const INSPECT_OPTIONS = Object.freeze({
  colors: false,
  depth: 8,
  maxArrayLength: 200,
  maxStringLength: 16_384,
  breakLength: 120,
  compact: 3,
});

function bounded(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const marker = `… [truncated ${text.length - limit} chars]`;
  return `${text.slice(0, Math.max(0, limit - marker.length))}${marker}`;
}

export function render(value: unknown): string {
  return bounded(inspect(value, INSPECT_OPTIONS), DEBUG_RENDERED_VALUE_MAX_CHARS);
}

export function renderError(cause: unknown): string {
  const detail = cause instanceof Error ? cause.stack || cause.message : render(cause);
  return bounded(detail, DEBUG_RENDERED_VALUE_MAX_CHARS);
}

function captureConsole(): { readonly console: ProgramConsole; readonly lines: string[] } {
  const lines: string[] = [];
  let usedCharacters = 0;
  let truncated = false;

  const write = (level: string, values: unknown[]) => {
    if (truncated) return;
    const formatted = `[${level}] ${formatWithOptions(INSPECT_OPTIONS, ...values)}`;
    const remaining = DEBUG_LOG_MAX_CHARS - usedCharacters;
    if (lines.length >= DEBUG_LOG_MAX_LINES || remaining <= 0) {
      truncated = true;
      return;
    }
    const line = bounded(formatted, remaining);
    lines.push(line);
    usedCharacters += line.length;
    truncated = line.length < formatted.length;
  };

  return {
    lines,
    console: {
      log: (...values) => write("log", values),
      info: (...values) => write("info", values),
      warn: (...values) => write("warn", values),
      error: (...values) => write("error", values),
      debug: (...values) => write("debug", values),
      dir: (...values) => write("dir", values),
    },
  };
}

/** Compile and execute one unrestricted debug program against the live host bot. */
export async function executeDebugJavaScript(
  bot: Bot,
  request: DebugExecuteJavaScriptRequest,
  signal?: AbortSignal,
  scriptDirs: readonly string[] = [],
): Promise<DebugExecuteJavaScriptResult> {
  const capture = captureConsole();
  const stop = new AbortController();
  const timer = setTimeout(
    () => stop.abort(new Error(`[DEBUG_TIMEOUT] The program ran past ${request.timeout_ms} ms and was stopped.`)),
    request.timeout_ms,
  );
  const cancel = () => stop.abort(signal?.reason ?? new Error("The program was cancelled."));
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  try {
    const running = runProgram(request.code, "debug_execute_javascript.mcp.js", {
      bot,
      console: capture.console,
      scriptDirs,
      stop: stop.signal,
      act: async () => ({
        state: "refused",
        code: "PROGRAM_FOREGROUND_HELD",
        error: "debug_execute_javascript already holds the foreground. Use daemon_start to call host actions with act().",
      }),
    });
    const value = await untilStopped(running, stop.signal);
    return {
      status: "succeeded",
      execution: { value: render(value), logs: capture.lines },
    };
  } catch (cause) {
    const execution = { value: "<program threw before returning>", logs: capture.lines };
    if (!stop.signal.aborted) return { status: "failed", error: renderError(cause), execution };
    // Movement keys the program held are released by the next action's body preparation; digging is not.
    bot.stopDigging();
    const error = renderError(stop.signal.reason);
    return signal?.aborted ? { status: "cancelled", error, execution } : { status: "failed", error, execution };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export function formatDebugExecuteJavaScriptResult(result: DebugExecuteJavaScriptResult): string {
  const logs = result.execution.logs.length > 0 ? result.execution.logs.join("\n") : "(no console output)";
  const evidence = [
    "### Return value",
    markdownCodeBlock(result.execution.value),
    "### Console",
    markdownCodeBlock(logs),
  ].join("\n\n");
  return result.status === "succeeded" ? evidence : `**Observed stop:** ${result.error}\n\n${evidence}`;
}

/** Define the opt-in host-debug action. */
export function createDebugExecuteJavaScriptAction(bot: Bot, scriptDirs: readonly string[] = []) {
  return defineAction({
    checkpointSchema: executionCheckpointSchema,
    name: DEBUG_EXECUTE_JAVASCRIPT,
    description: DEBUG_EXECUTE_JAVASCRIPT_DESCRIPTION,
    inputSchema: debugExecuteJavaScriptInputSchema,
    resultSchema: debugExecuteJavaScriptResultSchema,
    formatResult: formatDebugExecuteJavaScriptResult,
    execution: { kind: "task" },
    annotations: {
      title: DEBUG_EXECUTE_JAVASCRIPT,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    parse: (input: unknown) => debugExecuteJavaScriptInputSchema.parse(input ?? {}),
    execute: (request, context) => executeDebugJavaScript(bot, request, context.signal, scriptDirs),
  });
}
