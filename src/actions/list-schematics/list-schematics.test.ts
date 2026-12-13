import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { botFixture } from "../../test-support/bot.js";
import { schematicLibrary } from "../../test-support/schematic-library.js";
import { createListSchematicsAction, formatListSchematicsResult } from "./list-schematics.js";

function library(t: { after(fn: () => void): void }) {
  const directory = schematicLibrary(t, {
    hut: {
      manifest: { title: "Stone hut", tags: ["house"], description: "A small stone hut." },
      blocks: [
        { x: 0, y: 0, z: 0, name: "cobblestone" },
        { x: 1, y: 0, z: 0, name: "cobblestone" },
        { x: 1, y: 1, z: 0, name: "oak_stairs", properties: { facing: "north", half: "bottom" } },
        { x: 0, y: 1, z: 0, name: "redstone_wire" },
      ],
    },
    "iron-farm": {
      manifest: { title: "Iron farm", tags: ["farm", "iron"], description: "Golems for iron." },
      blocks: [{ x: 0, y: 0, z: 0, name: "repeater", properties: { facing: "east", delay: "4" } }],
    },
  });
  mkdirSync(join(directory, "broken"));
  return directory;
}

test("the catalogue lists each build's size and placeable blocks, filters by words, and names broken folders", async (t) => {
  const action = createListSchematicsAction(botFixture(), library(t));
  const all = await action.execute!(action.parse({}), {});
  assert.equal(all.status, "succeeded");
  if (all.status !== "succeeded") return;
  assert.deepEqual(
    all.catalogue?.map((entry) => [entry.name, entry.size, entry.blocks, entry.placeable]),
    [
      ["hut", { x: 2, y: 2, z: 1 }, 4, 3],
      ["iron-farm", { x: 1, y: 1, z: 1 }, 1, 1],
    ],
  );
  assert.deepEqual(all.problems?.map((problem) => problem.name), ["broken"]);
  const farms = await action.execute!(action.parse({ query: "IRON farm" }), {});
  assert.deepEqual(farms.status === "succeeded" && farms.catalogue?.map((entry) => entry.name), ["iron-farm"]);
});

test("one build shows materials against what is carried, what is left out, and its layers", async (t) => {
  const bot = botFixture({ items: [{ name: "cobblestone", count: 5 }] });
  const action = createListSchematicsAction(bot, library(t));
  const result = await action.execute!(action.parse({ name: "hut" }), {});
  if (result.status !== "succeeded" || !result.schematic) assert.fail(JSON.stringify(result));
  const detail = result.schematic;
  assert.deepEqual(detail.materials, [
    { block: "cobblestone", count: 2, carried: 5 },
    { block: "oak_stairs", count: 1, carried: 0 },
  ]);
  assert.deepEqual(detail.skipped, [{ block: "redstone_wire", reason: "no_item", count: 1 }]);
  assert.deepEqual(detail.layers.layers, [
    { y: 0, rows: ["AA"] },
    { y: 1, rows: ["CB"] },
  ]);
  const markdown = formatListSchematicsResult(result);
  assert.match(markdown, /`B` oak_stairs\[facing=north,half=bottom\]/);

  const farm = await action.execute!(action.parse({ name: "iron-farm" }), {});
  assert.deepEqual(farm.status === "succeeded" && farm.schematic?.dropped, [{ block: "repeater", properties: ["delay"] }]);
  const missing = await action.execute!(action.parse({ name: "castle" }), {});
  assert.equal(missing.status, "failed");
});
