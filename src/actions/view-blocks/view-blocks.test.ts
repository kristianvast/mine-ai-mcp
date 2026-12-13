import assert from "node:assert/strict";
import test from "node:test";
import { Vec3 } from "vec3";
import { botFixture, registry } from "../../test-support/bot.js";
import { parseViewBlocksRequest } from "./contract.js";
import { formatViewBlocksResult, viewBlocks } from "./view-blocks.js";

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

interface Placed {
  readonly name: string;
  readonly properties?: Record<string, unknown>;
}

/** One loaded chunk column at the origin, y 0 to 80, holding the named blocks over air. */
function fakeBot(placed: Record<string, Placed>, feet = new Vec3(0.5, 64, 0.5)) {
  const stateOf = (name: string) => registry.blocksByName[name]!.defaultState;
  const sections = Array.from({ length: 5 }, (_unused, index) => {
    const sectionY = index * 16;
    return {
      solidBlockCount: 1,
      data: {},
      get: (local: { x: number; y: number; z: number }) => {
        const block = placed[key(local.x, sectionY + local.y, local.z)];
        return block ? stateOf(block.name) : 0;
      },
    };
  });
  return botFixture(
    { position: feet },
    {
      world: { getColumns: () => [{ chunkX: 0, chunkZ: 0, column: { minY: 0, sections } }] },
      blockAt: (at: Vec3) => {
        if (at.x < 0 || at.x > 15 || at.z < 0 || at.z > 15 || at.y < 0 || at.y >= 80) return null;
        const block = placed[key(at.x, at.y, at.z)];
        const name = block?.name ?? "air";
        const definition = registry.blocksByName[name]!;
        return {
          name,
          position: at,
          boundingBox: definition.boundingBox,
          getProperties: () => block?.properties ?? {},
        };
      },
    },
  );
}

test("a view needs at least one of find, box, cells, or build, dedupes names, and defaults the limit", () => {
  assert.throws(() => parseViewBlocksRequest({}), /needs find, box, cells, or build/);
  const parsed = parseViewBlocksRequest({ find: { block_names: ["obsidian", "obsidian", "lava"] } });
  assert.deepEqual(parsed.find, { blockNames: ["obsidian", "lava"], limit: 12 });
  assert.equal(parsed.box, null);
  assert.deepEqual(parsed.cells, []);
});

test("find lists the nearest matches across what is loaded, with what is above and below, and counts the rest", () => {
  const bot = fakeBot({
    [key(3, 64, 0)]: { name: "obsidian" },
    [key(3, 65, 0)]: { name: "lava", properties: { level: "0" } },
    [key(3, 63, 0)]: { name: "stone" },
    [key(10, 64, 0)]: { name: "obsidian" },
  });
  const result = viewBlocks(bot, { find: { blockNames: ["obsidian", "lava"], limit: 1 }, box: null, cells: [], build: null });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.blocks.find, [
    {
      name: "obsidian",
      found: 2,
      listed: [{ x: 3, y: 64, z: 0, name: "obsidian", shape: "solid", distance: 3, above: "lava", below: "stone" }],
    },
    {
      name: "lava",
      found: 1,
      listed: [
        { x: 3, y: 65, z: 0, name: "lava", shape: "liquid", level: 0, distance: 3.2, above: "air", below: "obsidian" },
      ],
    },
  ]);
  const markdown = formatViewBlocksResult(result);
  assert.match(markdown, /### obsidian: 2 loaded, nearest 1 listed/);
  assert.match(markdown, /- obsidian at 3, 64, 0, 3 blocks away \(solid\); above lava, below stone/);
  assert.match(markdown, /### lava: 1 loaded\n- lava at 3, 65, 0, 3.2 blocks away \(source\)/);
});

test("a name Minecraft has no block for fails the view rather than finding nothing", () => {
  const result = viewBlocks(fakeBot({}), { find: { blockNames: ["unobtainium"], limit: 12 }, box: null, cells: [], build: null });
  assert.equal(result.status, "failed");
  assert.match((result as { error: string }).error, /no block named unobtainium/);
});

test("a box is drawn top layer first as one grid per layer with a legend", () => {
  const bot = fakeBot({
    [key(4, 63, 4)]: { name: "stone" },
    [key(5, 63, 4)]: { name: "stone" },
    [key(4, 64, 4)]: { name: "water", properties: { level: 0 } },
  });
  const result = viewBlocks(bot, {
    find: null,
    box: { x: 4, y: 64, z: 4, halfWidth: 1, halfHeight: 1 },
    cells: [],
    build: null,
  });
  assert.equal(result.status, "succeeded");
  const layers = result.blocks.box!.layers;
  assert.deepEqual(
    layers.map((layer) => layer.y),
    [65, 64, 63],
  );
  assert.equal(layers[1]!.rows.length, 3);
  assert.deepEqual(layers[1]!.rows[1]!.blocks, ["air", "water", "air"]);
  const markdown = formatViewBlocksResult(result);
  assert.match(markdown, /### Box around 4, 64, 4 \(x 3\.\.5 across, z 3\.\.5 down\)/);
  assert.match(markdown, /y=63\n```\n    3  \. \. \.\n    4  \. A A\n    5  \. \. \.\n```/);
  assert.match(markdown, /Legend: \. air \(24\), A stone \(2\), ~ water \(1\)/);
});

test("cells report shape, liquid level, and waterlogging", () => {
  const bot = fakeBot({
    [key(1, 64, 1)]: { name: "water", properties: { level: 0 } },
    [key(2, 64, 1)]: { name: "water", properties: { level: 3 } },
    [key(3, 64, 1)]: { name: "oak_slab", properties: { waterlogged: true, type: "bottom" } },
    [key(4, 64, 1)]: { name: "stone" },
  });
  const result = viewBlocks(bot, {
    find: null,
    box: null,
    cells: [
      { x: 1, y: 64, z: 1 },
      { x: 2, y: 64, z: 1 },
      { x: 3, y: 64, z: 1 },
      { x: 4, y: 64, z: 1 },
      { x: 5, y: 64, z: 1 },
      { x: 40, y: 64, z: 1 },
    ],
    build: null,
  });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(
    result.blocks.cells.map((cell) => [cell.name, cell.shape, cell.level, cell.waterlogged]),
    [
      ["water", "liquid", 0, undefined],
      ["water", "liquid", 3, undefined],
      ["oak_slab", "solid", undefined, true],
      ["stone", "solid", undefined, undefined],
      ["air", "open", undefined, undefined],
      ["unloaded", "open", undefined, undefined],
    ],
  );
  const markdown = formatViewBlocksResult(result);
  assert.match(markdown, /- 1, 64, 1: water \(source\)/);
  assert.match(markdown, /- 2, 64, 1: water \(flowing level 3\)/);
  assert.match(markdown, /- 3, 64, 1: oak_slab \(solid, waterlogged\)/);
});

test("a build view's corners are normalized and its size and floor plans are bounded", () => {
  const parsed = parseViewBlocksRequest({ build: { from: { x: 4, y: 70, z: 9 }, to: { x: 1, y: 64, z: 2 }, floor_plans: [65, 68, 65] } });
  assert.deepEqual(parsed.build, { minX: 1, minY: 64, minZ: 2, maxX: 4, maxY: 70, maxZ: 9, floorPlans: [68, 65] });
  assert.throws(
    () => parseViewBlocksRequest({ build: { from: { x: 0, y: 64, z: 0 }, to: { x: 48, y: 64, z: 0 } } }),
    /at most 48 blocks along x and z/,
  );
  assert.throws(
    () => parseViewBlocksRequest({ build: { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 40, z: 0 } } }),
    /at most 40 blocks high/,
  );
  assert.throws(
    () => parseViewBlocksRequest({ build: { from: { x: 0, y: 64, z: 0 }, to: { x: 2, y: 66, z: 2 }, floor_plans: [70] } }),
    /Floor plan y=70 is outside/,
  );
});

test("a build view draws the top, each face as seen from outside, floor plans, and materials", () => {
  const placed: Record<string, Placed> = {
    [key(2, 65, 2)]: { name: "oak_log" },
    [key(2, 66, 2)]: { name: "oak_log" },
    [key(4, 65, 4)]: { name: "glass" },
  };
  for (let x = 2; x <= 4; x += 1) for (let z = 2; z <= 4; z += 1) placed[key(x, 64, z)] = { name: "stone" };
  const request = parseViewBlocksRequest({ build: { from: { x: 2, y: 64, z: 2 }, to: { x: 4, y: 66, z: 4 }, floor_plans: [65] } });
  const result = viewBlocks(fakeBot(placed), request);
  assert.equal(result.status, "succeeded");
  const view = result.blocks.build!;
  assert.deepEqual(view.top.map((row) => row.blocks), [
    ["oak_log", "stone", "stone"],
    ["stone", "stone", "stone"],
    ["stone", "stone", "glass"],
  ]);
  const face = (name: string) => view.elevations.find((elevation) => elevation.face === name)!;
  // From the north, looking south, east is on the left: x runs 4..2.
  assert.deepEqual([face("north").from, face("north").to], [4, 2]);
  assert.deepEqual(face("north").rows.map((row) => [row.y, row.blocks]), [
    [66, ["air", "air", "oak_log"]],
    [65, ["glass", "air", "oak_log"]],
    [64, ["stone", "stone", "stone"]],
  ]);
  assert.deepEqual(face("south").rows[1]!.blocks, ["oak_log", "air", "glass"]);
  // From the east, looking west, south is on the left: z runs 4..2.
  assert.deepEqual([face("east").from, face("east").to], [4, 2]);
  assert.deepEqual(face("east").rows[1]!.blocks, ["glass", "air", "oak_log"]);
  assert.deepEqual(face("west").rows[0]!.blocks, ["oak_log", "air", "air"]);
  assert.deepEqual(view.floorPlans.map((plan) => [plan.y, plan.rows.map((row) => row.blocks)]), [
    [65, [["oak_log", "air", "air"], ["air", "air", "air"], ["air", "air", "glass"]]],
  ]);
  assert.deepEqual(view.materials, [
    { name: "stone", count: 9 },
    { name: "oak_log", count: 2 },
    { name: "glass", count: 1 },
  ]);
  const markdown = formatViewBlocksResult(result);
  assert.match(markdown, /### Build from 2, 64, 2 to 4, 66, 4/);
  assert.match(markdown, /North face, as seen from outside \(x 4\.\.2 left to right, y down\)/);
  assert.match(markdown, /Floor plan at y=65/);
  assert.match(markdown, /Materials: stone 9, oak_log 2, glass 1/);
});
