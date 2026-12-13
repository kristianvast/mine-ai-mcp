import { executionCheckpointSchema } from "../checkpoint-schemas.js";
import { defineAction } from "../action.js";
import {
  LEAVE_SERVER,
  LEAVE_SERVER_DESCRIPTION,
  leaveServerInputSchema,
  leaveServerOutcomes,
  leaveServerResultSchema,
  type LeaveServerRequest,
  type LeaveServerResult,
} from "./contract.js";

/** Asks the supervising host to drop the connection and rejoin after the given delay. */
export type LeaveServer = (rejoinAfterMs: number) => void;

export function leaveServer(request: LeaveServerRequest, leave: LeaveServer | undefined): LeaveServerResult {
  if (!leave) return { status: "failed", error: leaveServerOutcomes.unavailable };
  leave(request.rejoinAfterMs);
  return { status: "succeeded", rejoinAfterSeconds: request.rejoinAfterMs / 1_000 };
}

export function formatLeaveServerResult(result: LeaveServerResult): string {
  return result.status === "succeeded"
    ? `Leaving the server now; the host rejoins after ${result.rejoinAfterSeconds} seconds. Tools are unavailable until then.`
    : `**Observed stop:** ${result.error}`;
}

export function createLeaveServerAction(leave: LeaveServer | undefined) {
  return defineAction({
    checkpointSchema: executionCheckpointSchema,
    name: LEAVE_SERVER,
    description: LEAVE_SERVER_DESCRIPTION,
    inputSchema: leaveServerInputSchema,
    resultSchema: leaveServerResultSchema,
    formatResult: formatLeaveServerResult,
    execution: { kind: "control" },
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    parse: (input: unknown): LeaveServerRequest => ({
      rejoinAfterMs: leaveServerInputSchema.parse(input ?? {}).rejoin_after_s * 1_000,
    }),
    execute: async (request) => leaveServer(request, leave),
  });
}
