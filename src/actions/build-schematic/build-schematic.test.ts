import assert from "node:assert/strict";
import test from "node:test";
import { Vec3 } from "vec3";
import { schematicLibrary } from "../../test-support/schematic-library.js";
import { structureWorld } from "../../test-support/structure-world.js";
import { createBuildSchematicAction, formatBuildSchematicResult } from "./build-schematic.js";

const wall = [
  { x: 0, y: 0, z: 0, name: "cobblestone" },
  { x: 1, y: 0, z: 0, name: "cobblestone" },
  { x: 2, y: 0, z: 0, name: "cobblestone" },
  { x: 1, y: 1, z: 0, name: "wall_torch", properties: { facing: "south" } },
];

test("a library build is turned into place, built, and its unplaceable blocks reported", async (t) => {
  const directory = schematicLibrary(t, { wall: { blocks: wall } });
  const { bot, blocks, physics } = structureWorld();
  const action = createBuildSchematicAction(bot, {} as never, directory, physics);
  const result = await action.execute!(action.parse({ name: "wall", origin: { x: 3, y: 64, z: 0 }, rotation: 90 }), {});
  assert.equal(result.status, "succeeded", formatBuildSchematicResult(result));
  assert.deepEqual(result.placement, { rotation: 90, mirror: false, min: { x: 3, y: 64, z: 0 }, max: { x: 3, y: 65, z: 2 } });
  assert.equal(result.structure?.placed, 3);
  for (const z of [0, 1, 2]) assert.equal(blocks.get(`3,64,${z}`)?.name, "cobblestone");
  assert.deepEqual(result.skipped, [{ block: "wall_torch", reason: "no_item", count: 1 }]);
  assert.match(formatBuildSchematicResult(result), /no item of the same name/);
});

test("an adapted build swaps blocks and builds only the layers asked for", async (t) => {
  const directory = schematicLibrary(t, {
    tower: {
      blocks: [
        { x: 0, y: 0, z: 0, name: "stone_bricks" },
        { x: 1, y: 0, z: 0, name: "stone_bricks" },
        { x: 0, y: 1, z: 0, name: "stone_bricks" },
      ],
    },
  });
  const { bot, blocks, physics } = structureWorld();
  const action = createBuildSchematicAction(bot, {} as never, directory, physics);
  const result = await action.execute!(
    action.parse({
      name: "tower",
      origin: { x: 3, y: 64, z: 0 },
      replace: [{ from: "stone_bricks", to: "obsidian" }],
      to_y: 0,
    }),
    {},
  );
  assert.equal(result.status, "succeeded", formatBuildSchematicResult(result));
  assert.equal(result.cells, 2);
  assert.equal(blocks.get("3,64,0")?.name, "obsidian");
  assert.equal(blocks.get("4,64,0")?.name, "obsidian");
  assert.equal(blocks.get("3,65,0"), undefined, "layer 1 was not asked for");
});

test("an unknown build and a build with nothing left to place are refused before building", async (t) => {
  const directory = schematicLibrary(t, { wall: { blocks: wall } });
  const { bot, physics, placements } = structureWorld();
  const action = createBuildSchematicAction(bot, {} as never, directory, physics);
  const missing = await action.execute!(action.parse({ name: "castle", origin: { x: 3, y: 64, z: 0 } }), {});
  assert.equal(missing.status, "failed");
  assert.match("error" in missing ? missing.error : "", /SCHEMATIC_UNAVAILABLE.*castle/);
  assert.equal(missing.placement, null);
  const empty = await action.execute!(
    action.parse({ name: "wall", origin: { x: 3, y: 64, z: 0 }, skip: ["cobblestone"] }),
    {},
  );
  assert.match("error" in empty ? empty.error : "", /SCHEMATIC_NOTHING_TO_BUILD/);
  assert.deepEqual(placements, []);
});

test("a design larger than one structure is built in batches, resuming where the world already matches", async (t) => {
  const floor: { x: number; y: number; z: number; name: string }[] = [];
  for (let y = 0; y < 2; y += 1) {
    for (let x = 0; x < 40; x += 1) for (let z = 0; z < 13; z += 1) floor.push({ x, y, z, name: "cobblestone" });
  }
  const directory = schematicLibrary(t, { slab: { blocks: floor } });
  const { bot, physics, placements, put } = structureWorld();
  // Everything but the last cell is already built, as after an earlier run that stopped one block short.
  const last = { x: -5 + 39, y: 65, z: -6 + 12 };
  for (const cell of floor) {
    const at = new Vec3(-5 + cell.x, 64 + cell.y, -6 + cell.z);
    if (at.x !== last.x || at.y !== last.y || at.z !== last.z) put(at, "cobblestone");
  }
  const action = createBuildSchematicAction(bot, {} as never, directory, physics);
  const result = await action.execute!(action.parse({ name: "slab", origin: { x: -5, y: 64, z: -6 } }), {});
  assert.equal(result.status, "succeeded", formatBuildSchematicResult(result));
  assert.deepEqual(result.batches, { built: 2, total: 2 });
  assert.equal(result.structure?.cells, floor.length);
  assert.equal(result.structure?.correct, floor.length);
  assert.deepEqual(placements, [`${last.x},${last.y},${last.z}`]);
});
