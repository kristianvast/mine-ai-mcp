import assert from "node:assert/strict";
import test from "node:test";
import {
  allowsSupport,
  matchesOrientation,
  missingOrientationProperty,
  orientationLook,
} from "./block-orientation.js";

const block = (properties: Record<string, unknown>) => ({ getProperties: () => properties });

test("a stair is placed looking the way it faces, a furnace looking away from its front", () => {
  assert.deepEqual(orientationLook("oak_stairs", { facing: "north" }), { x: 0, y: 0, z: -1 });
  assert.deepEqual(orientationLook("furnace", { facing: "north" }), { x: -0, y: 0, z: 1 });
  assert.equal(orientationLook("oak_stairs", { half: "top" }), undefined);
});

test("the requested half and axis decide which neighbours may support the placement", () => {
  const floor = { x: 0, y: -1, z: 0 };
  const ceiling = { x: 0, y: 1, z: 0 };
  const east = { x: 1, y: 0, z: 0 };
  assert.equal(allowsSupport({ half: "top" }, floor), false, "a floor click makes a bottom half");
  assert.equal(allowsSupport({ half: "top" }, ceiling), true);
  assert.equal(allowsSupport({ half: "bottom" }, ceiling), false);
  assert.equal(allowsSupport({ axis: "x" }, east), true);
  assert.equal(allowsSupport({ axis: "x" }, floor), false, "a log placed on the floor stands upright");
  assert.equal(allowsSupport(undefined, ceiling), true);
});

test("orientation is read from the block's own properties, slabs naming their half type", () => {
  assert.equal(matchesOrientation(block({ facing: "north", half: "top" }), { facing: "north", half: "top" }), true);
  assert.equal(matchesOrientation(block({ facing: "east", half: "top" }), { facing: "north" }), false);
  assert.equal(matchesOrientation(block({ type: "top" }), { half: "top" }), true);
  assert.equal(matchesOrientation(block({ type: "double" }), { half: "top" }), false);
  assert.equal(matchesOrientation(block({ axis: "z" }), { axis: "x" }), false);
  assert.equal(matchesOrientation(block({}), undefined), true);
});

test("a block that cannot hold the requested orientation is named before anything is placed", () => {
  const stairs = [
    { name: "facing", values: ["north", "south", "west", "east"] },
    { name: "half", values: ["top", "bottom"] },
  ];
  assert.equal(missingOrientationProperty(stairs, { facing: "west", half: "top" }), null);
  assert.equal(missingOrientationProperty([{ name: "type", values: ["top", "bottom", "double"] }], { half: "top" }), null);
  assert.equal(missingOrientationProperty([], { facing: "north" }), "facing");
  assert.equal(missingOrientationProperty(stairs, { axis: "y" }), "axis");
});
