import assert from "node:assert/strict";
import test from "node:test";
import { ActionRunner } from "../../runner/action-runner.js";
import { botFixture } from "../../test-support/bot.js";
import { pixels } from "../../test-support/png.js";
import { createViewFirstPersonAction } from "./index.js";

test("the default camera uses observed eye height and the bot's heading without a save directory", async () => {
  const bot = botFixture({ blocks: { "-3,64,0": "red_concrete" } });
  bot.entity.yaw = Math.PI / 2;
  Object.assign(bot.entity, { eyeHeight: 0.9 });
  const action = createViewFirstPersonAction(bot);

  const { result } = await new ActionRunner().run(action, {});

  assert.equal(result.status, "succeeded");
  assert.ok("screenshot" in result);
  const { png, width, height, savedAs } = result.screenshot;
  assert.deepEqual([width, height, savedAs], [640, 360, null]);
  assert.ok(png);
  const [r, g, b] = pixels({ png: Buffer.from(png, "base64"), width, height })(320, 180);
  assert.ok(r > 2 * Math.max(g, b), `expected the block at the bot's eye level to the west, got ${[r, g, b]}`);
});
