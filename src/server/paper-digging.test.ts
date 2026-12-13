import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type { Bot } from "mineflayer";
import type { Item } from "prismarine-item";
import { botFixture } from "../test-support/bot.js";
import { registry263 } from "../test-support/paper-crafting.js";
import { attachPaperDigging } from "./paper-digging.js";

type Block = Parameters<Bot["digTime"]>[0];
const require = createRequire(import.meta.url);
const installDigging = require("mineflayer/lib/plugins/digging") as (bot: Bot) => void;
const PaperItem = (require("prismarine-item") as (registry: Bot["registry"]) => typeof Item)(registry263);

test("native dig time combines 26.3 tool and helmet enchantment components", () => {
  const enchanted = (name: string, enchantment: string, level: number) => PaperItem.fromNotch({
    itemId: registry263.itemsByName[name]!.id,
    itemCount: 1,
    components: [{
      type: "enchantments",
      data: { enchantments: [{ id: registry263.enchantmentsByName[enchantment]!.id, level }] },
    }],
    removeComponents: [],
  });
  const heldItem = enchanted("diamond_pickaxe", "efficiency", 4);
  const helmet = enchanted("iron_helmet", "aqua_affinity", 1);
  assert.ok(heldItem);
  assert.ok(helmet);
  const bot = botFixture({}, {
    registry: registry263,
    supportFeature: registry263.supportFeature,
    heldItem,
  });
  bot.inventory.slots[5] = helmet;
  installDigging(bot);
  const block = {
    digTime: (type: number, _creative: boolean, _water: boolean, _airborne: boolean, enchants: unknown) => {
      assert.equal(type, heldItem.type);
      assert.deepEqual(enchants, [{ name: "efficiency", lvl: 4 }, { name: "aqua_affinity", lvl: 1 }]);
      return 123;
    },
  } as Block;

  assert.throws(() => bot.digTime(block), /enchantments\.concat is not a function/);
  attachPaperDigging(bot);
  assert.equal(bot.digTime(block), 123);
});
