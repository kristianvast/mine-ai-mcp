import { z } from "zod";
import type { Action } from "../actions/action.js";
import type { DispatchProgramAction } from "../actions/debug-execute-javascript/program.js";
import type { MinecraftRuntime } from "./minecraft-runtime.js";

const programArguments = z.looseObject({
  rationale: z.string().trim().min(1).max(200).default("Run a host action from a daemon program."),
});

function excluded(name: string): boolean {
  // Programs manage their own lifetimes; session and protocol controls belong to the supervisor.
  return name.startsWith("daemon_") || name.startsWith("debug_") ||
    name === "leave_server" || name === "wait_for_action" || name === "cancel_foreground_action";
}

export function createProgramActionDispatch(runtime: Pick<
  MinecraftRuntime, "actions" | "asyncActions" | "run" | "recordActionRequest" | "recordActionResponse"
>): DispatchProgramAction {
  const actions = new Map<string, Action>(runtime.actions.map((action) => [action.name, action]));
  return async (name, raw, signal) => {
    const refuse = (code: string, error: string) => ({ state: "refused", code, error });
    if (typeof name !== "string") return refuse("INVALID_ARGUMENTS", "Pass the MCP tool name as a string.");
    if (excluded(name)) return refuse("PROGRAM_ACTION_UNAVAILABLE", `${name} is not available from a daemon program.`);
    const action = actions.get(name);
    if (!action) return refuse("UNKNOWN_ACTION", `No registered host action named ${name}.`);

    const supplied = programArguments.safeParse(raw === undefined ? {} : raw);
    if (!supplied.success) return refuse("INVALID_ARGUMENTS", supplied.error.message);
    const { rationale, ...input } = supplied.data;
    const parsed = action.inputSchema.safeParse(input);
    if (!parsed.success) return refuse("INVALID_ARGUMENTS", parsed.error.message);
    const started = Date.now();
    const requestId = runtime.recordActionRequest({
      actionName: name, rationale, requestedAt: new Date(started).toISOString(),
      request: { ...parsed.data, rationale },
    });
    const outcome = action.execution.kind === "task" || action.execution.kind === "resumable_task"
      ? await runtime.asyncActions.runToSettlement(action, parsed.data, { requestId, rationale, signal })
      : { state: "settled" as const, output: action.outputSchema.parse(await runtime.run(action, parsed.data, signal, requestId)) };
    try {
      runtime.recordActionResponse({
        requestId, respondedAt: new Date().toISOString(), durationMs: Date.now() - started,
        status: outcome.state === "settled" ? outcome.output.result.status : outcome.state,
        response: outcome,
      });
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause);
      process.stderr.write(`[mine-ai-mcp] Could not record response for daemon request ${requestId} (${name}): ${error}\n`);
    }
    return outcome;
  };
}
