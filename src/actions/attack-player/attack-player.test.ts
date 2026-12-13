import assert from "node:assert/strict";
import test from "node:test";
import { Vec3 } from "vec3";
import type { CombatController, CombatOutcome } from "../../survival/combat/contract.js";
import type { CombatHandoff } from "../../survival/combat/handoff.js";
import { botFixture } from "../../test-support/bot.js";
import { attackPlayer, formatAttackPlayerResult } from "./attack-player.js";

const RIVAL = { id: 42, name: "player", type: "player", username: "Rival", isValid: true, position: new Vec3(3, 0, 0) };

function combatFake(outcome: Partial<CombatOutcome> & Pick<CombatOutcome, "kind">, handoff: CombatHandoff["kind"] = "safe") {
  const engaged: { targetId: number; movement: string }[] = [];
  let finished = 0;
  const controller = {
    engage: async (targetId: number, _signal: AbortSignal, movement: string) => {
      engaged.push({ targetId, movement });
      return { targetId, attacks: 4, stylesUsed: ["melee"], weaponsUsed: ["iron_sword"], shieldRaisedSwings: 0,
        projectileGuards: 0, explosions: 0, ...outcome } as CombatOutcome;
    },
    finish: async (): Promise<CombatHandoff> => {
      finished++;
      const position = { x: 0, y: 0, z: 0 };
      return handoff === "safe"
        ? { kind: "safe", basis: "clear", position, observedAt: 0 }
        : { kind: "unsafe", reason: "still in contact", position, observedAt: 0 };
    },
  } as unknown as CombatController;
  return { controller, engaged, finished: () => finished };
}

function botWithRival() {
  return botFixture({ username: "Friday", players: { Rival: { username: "Rival", entity: RIVAL } } }, { health: 20 });
}

test("pursues the named player through the combat controller and reports the kill", async () => {
  const combat = combatFake({ kind: "died" });
  const result = await attackPlayer(botWithRival(), combat.controller, { username: "rival" }, {});

  assert.deepEqual(combat.engaged, [{ targetId: 42, movement: "pursue" }]);
  assert.equal(combat.finished(), 1, "the body is handed back through a secured handoff");
  assert.equal(result.status, "succeeded");
  assert.equal(result.fight.username, "Rival");
  assert.equal(result.fight.outcome, "died");
  assert.equal(result.fight.attacks, 4);
  assert.match(formatAttackPlayerResult(result), /Killed \*\*Rival\*\* with 4 attacks/);
});

test("refuses an unloaded player and itself without engaging", async () => {
  const combat = combatFake({ kind: "died" });
  const missing = await attackPlayer(botWithRival(), combat.controller, { username: "Nobody" }, {});
  const self = await attackPlayer(botWithRival(), combat.controller, { username: "friday" }, {});

  assert.equal(missing.status, "failed");
  assert.equal(missing.fight.outcome, "not_loaded");
  assert.match(missing.status === "failed" ? missing.error : "", /ATTACK_PLAYER_NOT_LOADED/);
  assert.match(self.status === "failed" ? self.error : "", /ATTACK_PLAYER_SELF/);
  assert.deepEqual(combat.engaged, []);
});

test("a fight that ends without a kill fails with the controller's outcome and observation", async () => {
  const combat = combatFake({ kind: "unreachable", observation: "no route reached it" } as Partial<CombatOutcome> & {
    kind: "unreachable";
  });
  const result = await attackPlayer(botWithRival(), combat.controller, { username: "Rival" }, {});

  assert.equal(result.status, "failed");
  assert.equal(result.fight.outcome, "unreachable");
  assert.match(result.status === "failed" ? result.error : "", /ATTACK_PLAYER_UNREACHABLE.*no route reached it/);
});

test("a kill followed by an unsafe handoff is partial", async () => {
  const combat = combatFake({ kind: "died" }, "unsafe");
  const result = await attackPlayer(botWithRival(), combat.controller, { username: "Rival" }, {});

  assert.equal(result.status, "partial");
  assert.equal(result.fight.handoff, "unsafe");
  assert.match(result.status === "partial" ? result.error : "", /ATTACK_PLAYER_UNSAFE_HANDOFF/);
});
