// Check the public renderer at the decoded image boundary, not at rasterizer internals.
import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { renderView } from "./render.js";
import type { RenderedImage, VoxelCell, VoxelScene } from "./render.js";

// The repo's Node types do not declare Bun globals; describe only the method used here.
declare const Bun: {
  readonly Image: new (png: Uint8Array) => {
    metadata(): Promise<{ readonly width: number; readonly height: number; readonly format: string }>;
  };
};
const full = [0, 0, 0, 1, 1, 1] as const;
const air: VoxelCell = { name: "air", box: null };
const block = (name: string): VoxelCell => ({ name, box: full });
const size = { x: 3, y: 3, z: 3 };

function pixels({ png, width, height }: RenderedImage) {
  const buffer = Buffer.from(png);
  const chunks: Buffer[] = [];
  for (let at = 8; at + 12 <= buffer.length;) {
    const length = buffer.readUInt32BE(at);
    if (buffer.toString("ascii", at + 4, at + 8) === "IDAT") chunks.push(buffer.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const stride = 1 + width * 4;
  const data = inflateSync(Buffer.concat(chunks));
  assert.equal(data.length, height * stride);
  for (let y = 0; y < height; y++) assert.equal(data[y * stride], 0);
  return (x: number, y: number): readonly [number, number, number, number] => {
    const i = y * stride + 1 + x * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };
}

function assertStone([r, g, b, a]: ReturnType<ReturnType<typeof pixels>>) {
  assert.ok(r >= 55 && r <= 140 && Math.max(r, g, b) - Math.min(r, g, b) <= 8,
    `expected a medium grey stone pixel; got ${[r, g, b]}`);
  assert.equal(a, 255);
}

test("the PNG reports the rendered dimensions and respects maxSize", async () => {
  const image = renderView({ size: { x: 5, y: 3, z: 3 }, cell: () => air }, "north", { maxSize: 96 });
  const { width, height, format } = await new Bun.Image(image.png).metadata();
  assert.deepEqual([width, height, format], [image.width, image.height, "png"]);
  assert.equal(width, 96);
  assert.ok(height < width);
});

test("an all-air isometric scene contains only the opaque sky gradient", () => {
  const image = renderView({ size, cell: () => air }, "iso_se", { maxSize: 80 });
  const at = pixels(image);
  for (let y = 0; y < image.height; y++) {
    const color = at(0, y);
    assert.ok(color[0] < color[1] && color[1] < color[2] && color[3] === 255);
    if (y > 0) assert.ok(color[0] >= at(0, y - 1)[0]);
    for (let x = 1; x < image.width; x++) assert.deepEqual(at(x, y), color);
  }
  assert.ok(at(0, 0)[0] < at(0, image.height - 1)[0]);
});

test("one centered stone cube covers the center in isometric and north views", () => {
  const stone = block("stone");
  const scene: VoxelScene = { size, cell: (x, y, z) => x === 1 && y === 1 && z === 1 ? stone : air };
  for (const view of ["iso_se", "north"] as const) {
    const image = renderView(scene, view);
    assertStone(pixels(image)(image.width >> 1, image.height >> 1));
  }
});

test("the north elevation puts the easternmost cell on the left", () => {
  const stone = block("stone");
  const image = renderView({ size, cell: (x, y, z) => x === 2 && y === 1 && z === 0 ? stone : air }, "north");
  const at = pixels(image), y = image.height >> 1;
  assertStone(at(Math.floor(image.width * 0.23), y));
  assert.deepEqual(at(Math.floor(image.width * 0.77), y), at(image.width - 1, y));
});

test("glass over a red block in top view contributes color without hiding the red", () => {
  const glass = block("glass"), red = block("red_concrete");
  function center(upper: VoxelCell, lower: VoxelCell) {
    const image = renderView({ size: { x: 1, y: 2, z: 1 }, cell: (_x, y) => y ? upper : lower }, "top");
    return pixels(image)(image.width >> 1, image.height >> 1);
  }
  const blend = center(glass, red), redOnly = center(air, red), glassOnly = center(glass, air);
  for (const channel of [1, 2] as const) {
    assert.ok(redOnly[channel] < blend[channel] && blend[channel] < glassOnly[channel],
      `channel ${channel}: expected ${redOnly[channel]} < ${blend[channel]} < ${glassOnly[channel]}`);
  }
});
