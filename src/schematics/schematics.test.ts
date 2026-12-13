import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import nbt from "prismarine-nbt";
import { registry } from "../test-support/bot.js";
import { schematicLibrary } from "../test-support/schematic-library.js";
import {
  drawLayers,
  listLibrary,
  loadSchematic,
  materials,
  placeBlocks,
  planCells,
  readSchematic,
  type Schematic,
} from "./index.js";

/** Litematica's packing written bit by bit, independently of the word arithmetic the reader uses. */
function packTight(values: readonly number[], bits: number): [number, number][] {
  const stream: number[] = [];
  for (const value of values) for (let bit = 0; bit < bits; bit += 1) stream.push((value >> bit) & 1);
  while (stream.length % 64 !== 0) stream.push(0);
  const longs: [number, number][] = [];
  for (let word = 0; word < stream.length / 64; word += 1) {
    let low = 0;
    let high = 0;
    for (let bit = 0; bit < 32; bit += 1) low |= stream[word * 64 + bit]! << bit;
    for (let bit = 0; bit < 32; bit += 1) high |= stream[word * 64 + 32 + bit]! << bit;
    longs.push([high | 0, low | 0]);
  }
  return longs;
}

const xyz = (x: number, y: number, z: number) => nbt.comp({ x: nbt.int(x), y: nbt.int(y), z: nbt.int(z) });
const state = (name: string, properties: Record<string, string> = {}) =>
  ({
    Name: nbt.string(name),
    ...(Object.keys(properties).length > 0 && {
      Properties: nbt.comp(Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, nbt.string(v)]))),
    }),
  }) as never;
const file = (root: unknown) => gzipSync(nbt.writeUncompressed(root as never));
const sorted = (schematic: Schematic) =>
  [...schematic.blocks].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x).map((b) => `${b.x},${b.y},${b.z} ${b.name}`);

test("a litematic's tightly packed states are read across word boundaries and its regions joined", async () => {
  // Five palette entries take three bits, so entry 21 straddles the first two longs.
  const palette = ["minecraft:air", "minecraft:stone", "minecraft:oak_planks", "minecraft:glass", "minecraft:dirt"];
  const values = Array.from({ length: 27 }, (_, index) => index % 5);
  const root = nbt.comp(
    {
      Version: nbt.int(6),
      Regions: nbt.comp({
        main: nbt.comp({
          Position: xyz(0, 0, 0),
          Size: xyz(3, 3, 3),
          BlockStatePalette: nbt.list(nbt.comp(palette.map((name) => state(name)))),
          BlockStates: nbt.longArray(packTight(values, 3) as never),
        }),
        // A negative size grows toward lower x: this one cell sits at x = -1.
        extra: nbt.comp({
          Position: xyz(-1, 0, 0),
          Size: xyz(-1, 1, 1),
          BlockStatePalette: nbt.list(nbt.comp([state("minecraft:air"), state("minecraft:gold_block")])),
          BlockStates: nbt.longArray(packTight([1], 2) as never),
        }),
      }),
    },
    "",
  );
  const schematic = await readSchematic(file(root), "test.litematic");
  assert.deepEqual(schematic.size, { x: 4, y: 3, z: 3 });
  const at = (x: number, y: number, z: number) => schematic.blocks.find((b) => b.x === x && b.y === y && b.z === z)?.name;
  assert.equal(at(0, 0, 0), "gold_block");
  // Index 21 is y 2, z 1, x 0 of the main region, shifted one east by the extra region.
  assert.equal(at(1, 2, 1), palette[21 % 5]!.replace("minecraft:", ""));
  assert.equal(at(1, 0, 0), undefined, "index 0 is air and left out");
  assert.equal(schematic.blocks.length, 1 + values.filter((value) => value !== 0).length);
});

test("Sponge v2 and v3 schematics decode varint palette indices", async () => {
  const v2 = nbt.comp(
    {
      Version: nbt.int(2),
      Width: nbt.short(2),
      Height: nbt.short(1),
      Length: nbt.short(1),
      Palette: nbt.comp({ "minecraft:air": nbt.int(0), "minecraft:oak_stairs[facing=east,half=top]": nbt.int(200) }),
      // 200 needs two varint bytes: 0xC8 0x01.
      BlockData: nbt.byteArray([-56, 1, 0]),
    },
    "Schematic",
  );
  const two = await readSchematic(file(v2), "house.schem");
  assert.deepEqual(two.blocks, [{ x: 0, y: 0, z: 0, name: "oak_stairs", properties: { facing: "east", half: "top" } }]);

  const v3 = nbt.comp(
    {
      Schematic: nbt.comp({
        Version: nbt.int(3),
        Width: nbt.short(1),
        Height: nbt.short(2),
        Length: nbt.short(1),
        Blocks: nbt.comp({
          Palette: nbt.comp({ "minecraft:stone": nbt.int(0), "minecraft:glass": nbt.int(1) }),
          Data: nbt.byteArray([0, 1]),
        }),
      }),
    },
    "",
  );
  assert.deepEqual(sorted(await readSchematic(file(v3), "tower.schem")), ["0,0,0 stone", "0,1,0 glass"]);
});

test("a structure block file reads its first palette, and unsupported files are refused with the reason", async () => {
  const root = nbt.comp(
    {
      DataVersion: nbt.int(4189),
      size: nbt.list(nbt.int([2, 1, 1])),
      palettes: nbt.list({
        type: "list",
        value: [nbt.comp([state("minecraft:cobblestone"), state("minecraft:air")])],
      } as never),
      blocks: nbt.list(
        nbt.comp([
          { pos: nbt.list(nbt.int([0, 0, 0])), state: nbt.int(0) },
          { pos: nbt.list(nbt.int([1, 0, 0])), state: nbt.int(1) },
        ]),
      ),
    },
    "",
  );
  assert.deepEqual(sorted(await readSchematic(file(root), "wall.nbt")), ["0,0,0 cobblestone"]);
  await assert.rejects(readSchematic(file(root), "old.schematic"), /Legacy \.schematic/);
  await assert.rejects(readSchematic(file(nbt.comp({ Regions: nbt.int(1) }, "")), "bad.litematic"));
});

test("rotation turns cells and facing clockwise, and mirroring flips east and west first", () => {
  const schematic: Schematic = {
    size: { x: 2, y: 1, z: 1 },
    blocks: [
      { x: 0, y: 0, z: 0, name: "oak_stairs", properties: { facing: "north" } },
      { x: 1, y: 0, z: 0, name: "oak_log", properties: { axis: "x" } },
    ],
  };
  const origin = { x: 10, y: 64, z: 10 };
  assert.deepEqual(placeBlocks(schematic, { origin, rotation: 90, mirror: false }), [
    { x: 10, y: 64, z: 10, name: "oak_stairs", properties: { facing: "east" } },
    { x: 10, y: 64, z: 11, name: "oak_log", properties: { axis: "z" } },
  ]);
  const mirrored = placeBlocks(
    { ...schematic, blocks: [{ x: 0, y: 0, z: 0, name: "furnace", properties: { facing: "east" } }] },
    { origin, rotation: 180, mirror: true },
  );
  // Mirrored to x 1 facing west, then turned half way round to x 0 facing east.
  assert.deepEqual(mirrored, [{ x: 10, y: 64, z: 10, name: "furnace", properties: { facing: "east" } }]);
});

test("cells keep facing, half and axis, and blocks the bots cannot place are reported", () => {
  const plan = planCells(
    [
      { x: 0, y: 0, z: 0, name: "oak_stairs", properties: { facing: "south", half: "top", shape: "straight" } },
      { x: 1, y: 0, z: 0, name: "oak_slab", properties: { type: "top", waterlogged: "false" } },
      { x: 2, y: 0, z: 0, name: "oak_door", properties: { half: "lower", facing: "east", hinge: "left" } },
      { x: 2, y: 1, z: 0, name: "oak_door", properties: { half: "upper", facing: "east", hinge: "left" } },
      { x: 3, y: 0, z: 0, name: "wall_torch", properties: { facing: "north" } },
      { x: 4, y: 0, z: 0, name: "repeater", properties: { facing: "west", delay: "3" } },
      { x: 5, y: 0, z: 0, name: "made_up_block", properties: {} },
    ],
    registry,
  );
  assert.deepEqual(plan.cells, [
    { x: 0, y: 0, z: 0, blockName: "oak_stairs", orientation: { facing: "south", half: "top" } },
    { x: 1, y: 0, z: 0, blockName: "oak_slab", orientation: { half: "top" } },
    { x: 2, y: 0, z: 0, blockName: "oak_door", orientation: { facing: "east" } },
    { x: 4, y: 0, z: 0, blockName: "repeater", orientation: { facing: "west" } },
  ]);
  assert.deepEqual(plan.skipped, [
    { block: "made_up_block", reason: "unknown_block", count: 1 },
    { block: "oak_door", reason: "second_half", count: 1 },
    { block: "wall_torch", reason: "no_item", count: 1 },
  ]);
  assert.deepEqual(plan.dropped, [
    { block: "oak_door", properties: ["hinge"] },
    { block: "repeater", properties: ["delay"] },
  ]);
  assert.deepEqual(materials([...plan.cells, plan.cells[0]!]), [
    { block: "oak_stairs", count: 2 },
    { block: "oak_door", count: 1 },
    { block: "oak_slab", count: 1 },
    { block: "repeater", count: 1 },
  ]);
});

test("layers are drawn north up with stable symbols, and a budget names the next layer to ask for", () => {
  const schematic: Schematic = {
    size: { x: 3, y: 3, z: 2 },
    blocks: [
      { x: 0, y: 0, z: 0, name: "stone", properties: {} },
      { x: 1, y: 0, z: 0, name: "stone", properties: {} },
      { x: 2, y: 0, z: 1, name: "oak_stairs", properties: { facing: "north", shape: "straight" } },
      { x: 1, y: 2, z: 1, name: "stone", properties: {} },
    ],
  };
  const view = drawLayers(schematic, 0, 2, 8);
  assert.deepEqual(view.layers, [{ y: 0, rows: ["AA.", "..B"] }]);
  assert.equal(view.next_from_y, 1);
  assert.deepEqual(view.legend, [
    { symbol: "A", block: "stone", count: 3 },
    { symbol: "B", block: "oak_stairs[facing=north]", count: 1 },
  ]);
  const upper = drawLayers(schematic, 2, 2, 1000);
  assert.deepEqual(upper.layers, [{ y: 2, rows: ["...", ".A."] }]);
  assert.equal(upper.next_from_y, null);
});

test("the library lists well-formed builds, explains malformed folders, and refuses unknown names", async (t) => {
  const directory = schematicLibrary(t, { hut: { blocks: [{ x: 0, y: 0, z: 0, name: "stone" }] } });
  mkdirSync(join(directory, "empty"));
  writeFileSync(join(directory, "empty", "schematic.json"), "{}");

  const { entries, problems } = listLibrary(directory);
  assert.deepEqual(entries.map((entry) => entry.name), ["hut"]);
  assert.deepEqual(problems.map((problem) => problem.name), ["empty"]);
  const { schematic } = await loadSchematic(directory, "hut");
  assert.deepEqual(sorted(schematic), ["0,0,0 stone"]);
  await assert.rejects(loadSchematic(directory, "castle"), /no build named castle/);
});
