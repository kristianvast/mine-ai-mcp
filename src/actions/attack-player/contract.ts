import { z } from "zod";
import { actionResultSchema } from "../action.js";

export const ATTACK_PLAYER = "attack_player" as const;
export const ATTACK_PLAYER_DESCRIPTION =
  "Fight one loaded player, by exact username, until it dies, escapes, or this bot must withdraw. Uses the shared combat controller under the current combat policy: the same weapons, shield, engagement health floor and withdrawal rules as any mob fight. Afterwards the bot secures a safe stance before control returns. The survival reflex already fights back against a player who hits this bot; this tool is the deliberate choice to start or continue a fight. Fails when the player is not loaded nearby. Does not chase across dimensions or after a respawn.";

export const attackPlayerInputSchema = z.strictObject({
  username: z.string().min(1).max(16).describe("Exact in-game name of the player to fight."),
});

export interface AttackPlayerRequest {
  readonly username: string;
}

export function parseAttackPlayerRequest(input: unknown): AttackPlayerRequest {
  return { username: attackPlayerInputSchema.parse(input ?? {}).username };
}

export const ATTACK_PLAYER_OUTCOMES = [
  "died",
  "target_lost",
  "cancelled",
  "bot_died",
  "capability_blocked",
  "defence_required",
  "unreachable",
  "failed",
  "not_loaded",
] as const;

export const attackPlayerEvidenceSchema = z.strictObject({
  username: z.string(),
  targetId: z.number().int().nullable(),
  outcome: z.enum(ATTACK_PLAYER_OUTCOMES),
  attacks: z.number().int().nonnegative(),
  weaponsUsed: z.array(z.string()),
  healthBefore: z.number(),
  healthAfter: z.number(),
  handoff: z.enum(["safe", "unsafe"]).nullable(),
});

export const attackPlayerResultSchema = actionResultSchema({ fight: attackPlayerEvidenceSchema });

export type AttackPlayerEvidence = z.output<typeof attackPlayerEvidenceSchema>;
export type AttackPlayerResult = z.output<typeof attackPlayerResultSchema>;

export const attackPlayerOutcomes = {
  self: () => "[ATTACK_PLAYER_SELF] A bot cannot attack itself.",
  notLoaded: (username: string) =>
    `[ATTACK_PLAYER_NOT_LOADED] ${username} is not a loaded player near this bot; move closer and try again.`,
  stopped: (username: string, outcome: string, observation: string | null) =>
    `[ATTACK_PLAYER_${outcome.toUpperCase()}] The fight with ${username} stopped: ${outcome.replaceAll("_", " ")}${observation ? ` (${observation})` : ""}.`,
  unsafeHandoff: (reason: string) => `[ATTACK_PLAYER_UNSAFE_HANDOFF] ${reason}`,
} as const;
