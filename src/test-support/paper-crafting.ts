import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import type { Bot } from "mineflayer";
import minecraftData from "minecraft-data";
import { botFixture } from "./bot.js";

type Recipe = ReturnType<Bot["recipesAll"]>[number];
const require = createRequire(import.meta.url);
const installInventory = require("mineflayer/lib/plugins/inventory") as (bot: Bot, options: object) => void;
const installCraft = require("mineflayer/lib/plugins/craft") as (bot: Bot) => void;
export const registry263 = require("prismarine-registry")("26.3") as Bot["registry"];
export const recipes263 = (require("prismarine-recipe")(registry263) as {
  Recipe: { find(item: number, metadata: null): Recipe[] };
}).Recipe;

/** Drive the actual pinned inventory/craft plugins with ordered server receipts. */
export function paperCraftBot() {
  const log = minecraftData("26.3").itemsByName.oak_log.id;
  const planks = minecraftData("26.3").itemsByName.oak_planks.id;
  const item = (itemId: number, itemCount: number) => ({
    itemId, itemCount, components: [], removeComponents: [],
  });
  const empty = item(0, 0);
  const slots = Array.from({ length: 46 }, () => empty);
  slots[9] = item(log, 2);
  const expected = [9, 4, 9, 0, 10, -999, 11, 4, 0, 10, -999];
  const confirmations: number[] = [];
  let stateId = 0;
  let carried = empty;
  let applications = 0;
  const client = Object.assign(new EventEmitter(), {
    write(name: string, click: { slot: number; stateId: number; windowId: number }) {
      if (name !== "window_click") return;
      const { slot } = click;
      assert.equal(click.windowId, 0);
      assert.equal(slot, expected.shift(), "must use the location in the last authoritative inventory");
      if (slot === 4) {
        assert.equal(click.stateId, -1, "the native slot-0 wait needs an authoritative receipt");
        slots[4] = item(log, 1);
        slots[0] = item(planks, 4);
        carried = carried.itemCount > 1 ? item(log, carried.itemCount - 1) : empty;
      } else if (slot === 0) {
        assert.equal(click.stateId, -1);
        carried = slots[0];
        slots[0] = slots[4] = empty;
      } else if (slot === 10) {
        slots[10] = item(planks, slots[10].itemCount + carried.itemCount);
        carried = empty;
      } else if (slot === -999) {
        if (++applications === 1) {
          // A server-side relocation is missed by the optimistic window.
          slots[11] = slots[9];
          slots[9] = empty;
        }
      } else {
        [slots[slot], carried] = [carried, slots[slot]];
      }
      if (click.stateId === -1) {
        // A matched state may omit unchanged results. A stale state gets a
        // full response after the click, not a locally fabricated slot event.
        const receipt = { windowId: 0, stateId: ++stateId, items: [...slots], carriedItem: carried };
        queueMicrotask(() => {
          confirmations.push(slot);
          client.emit("window_items", receipt);
        });
      }
    },
  });
  const bot = botFixture({}, {
    _client: client,
    registry: registry263,
    version: "26.3",
    supportFeature: registry263.supportFeature,
  });
  installInventory(bot, {});
  installCraft(bot);
  client.emit("window_items", { windowId: 0, stateId, items: [...slots], carriedItem: carried });
  return { bot, confirmations, expected };
}
