import type { Bot } from "mineflayer";
import type { CombatController } from "../../survival/combat/contract.js";
import { defineAction, type ActionContext } from "../action.js";
import { playerFightCheckpointSchema } from "../checkpoint-schemas.js";
import {
  ATTACK_PLAYER,
  ATTACK_PLAYER_DESCRIPTION,
  attackPlayerInputSchema,
  attackPlayerOutcomes,
  attackPlayerResultSchema,
  parseAttackPlayerRequest,
  type AttackPlayerEvidence,
  type AttackPlayerRequest,
  type AttackPlayerResult,
} from "./contract.js";

function loadedPlayer(bot: Bot, username: string) {
  const name =
    username in bot.players
      ? username
      : Object.keys(bot.players).find((key) => key.toLowerCase() === username.toLowerCase());
  const entity = name === undefined ? undefined : bot.players[name]?.entity;
  return entity?.isValid ? { name: name!, entity } : null;
}

export async function attackPlayer(
  bot: Bot,
  combat: CombatController,
  request: AttackPlayerRequest,
  context: ActionContext,
): Promise<AttackPlayerResult> {
  const healthBefore = bot.health;
  const evidence = (fields: Partial<AttackPlayerEvidence> & Pick<AttackPlayerEvidence, "outcome">): AttackPlayerEvidence => ({
    username: request.username,
    targetId: null,
    attacks: 0,
    weaponsUsed: [],
    healthBefore,
    healthAfter: bot.health,
    handoff: null,
    ...fields,
  });
  if (request.username.toLowerCase() === bot.username.toLowerCase())
    return { status: "failed", error: attackPlayerOutcomes.self(), fight: evidence({ outcome: "not_loaded" }) };
  const target = loadedPlayer(bot, request.username);
  if (!target)
    return {
      status: "failed",
      error: attackPlayerOutcomes.notLoaded(request.username),
      fight: evidence({ outcome: "not_loaded" }),
    };

  const signal = context.signal ?? new AbortController().signal;
  let phase = "fighting";
  let targetDied = false;
  context.observeProgress?.(() => ({
    baseline: { targetId: target.entity.id, health: healthBefore },
    checkpoint: {
      phase,
      targetId: target.entity.id,
      targetDistance: target.entity.isValid ? target.entity.position.distanceTo(bot.entity.position) : null,
      health: bot.health,
      targetDied,
    },
    completion: { kind: "event", observed: targetDied, owes: `Observed death of ${target.name}.` },
  }));
  const outcome = await combat.engage(target.entity.id, signal, "pursue");
  targetDied = outcome.kind === "died";
  phase = "securing";
  const handoff = signal.aborted ? null : await combat.finish(signal);
  const fight = evidence({
    username: target.name,
    targetId: target.entity.id,
    outcome: outcome.kind,
    attacks: outcome.attacks,
    weaponsUsed: [...outcome.weaponsUsed],
    healthAfter: bot.health,
    handoff: handoff?.kind ?? null,
  });
  if (outcome.kind === "cancelled" || signal.aborted)
    return { status: "cancelled", error: attackPlayerOutcomes.stopped(target.name, "cancelled", null), fight };
  const errors = [
    outcome.kind === "died"
      ? null
      : attackPlayerOutcomes.stopped(target.name, outcome.kind, "observation" in outcome ? outcome.observation : null),
    handoff?.kind === "unsafe" ? attackPlayerOutcomes.unsafeHandoff(handoff.reason) : null,
  ].filter((error) => error !== null);
  if (errors.length === 0) return { status: "succeeded", fight };
  return { status: outcome.kind === "died" ? "partial" : "failed", error: errors.join(" "), fight };
}

export function formatAttackPlayerResult(result: AttackPlayerResult): string {
  const { fight } = result;
  const lines = [
    fight.outcome === "died"
      ? `Killed **${fight.username}** with ${fight.attacks} attack${fight.attacks === 1 ? "" : "s"}.`
      : `Fight with **${fight.username}** ended: \`${fight.outcome}\` after ${fight.attacks} attack${fight.attacks === 1 ? "" : "s"}.`,
    `Health ${fight.healthBefore} -> ${fight.healthAfter}${fight.weaponsUsed.length ? `; used ${fight.weaponsUsed.map((weapon) => `\`${weapon}\``).join(", ")}` : ""}${fight.handoff ? `; handoff ${fight.handoff}` : ""}.`,
  ];
  if (result.status !== "succeeded") lines.push("", `**Observed stop:** ${result.error}`);
  return lines.join("\n");
}

export function createAttackPlayerAction(bot: Bot, combat: CombatController) {
  return defineAction({
    checkpointSchema: playerFightCheckpointSchema,
    name: ATTACK_PLAYER,
    description: ATTACK_PLAYER_DESCRIPTION,
    inputSchema: attackPlayerInputSchema,
    resultSchema: attackPlayerResultSchema,
    formatResult: formatAttackPlayerResult,
    execution: { kind: "task" },
    annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
    parse: parseAttackPlayerRequest,
    execute: (request, context) => attackPlayer(bot, combat, request, context),
  });
}
