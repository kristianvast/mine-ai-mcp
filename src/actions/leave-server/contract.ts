import { z } from "zod";

export const LEAVE_SERVER = "leave_server" as const;
export const LEAVE_SERVER_DESCRIPTION =
  "Disconnect from the Minecraft server and rejoin automatically after `rejoin_after_s` seconds, so the players who stay can skip the night by sleeping. Every tool is unavailable until the bot is back, and the session restarts then.";

export const leaveServerInputSchema = z.strictObject({
  rejoin_after_s: z
    .number()
    .int()
    .min(10)
    .max(300)
    .default(30)
    .describe("Seconds to stay offline before rejoining, from 10 to 300. Defaults to 30, enough for a night to skip."),
});

export interface LeaveServerRequest {
  readonly rejoinAfterMs: number;
}

export const leaveServerResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("succeeded"), rejoinAfterSeconds: z.number() }),
  z.strictObject({ status: z.literal("failed"), error: z.string() }),
]);

export type LeaveServerResult = z.output<typeof leaveServerResultSchema>;

export const leaveServerOutcomes = {
  unavailable:
    "[LEAVE_UNAVAILABLE] This host was not started by a supervisor that can rejoin, so leaving would end the bot's session for good.",
} as const;
