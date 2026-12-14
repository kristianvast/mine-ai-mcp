import assert from "node:assert/strict";
import test from "node:test";
import { pixels } from "../../test-support/png.js";
import type { EntityBox } from "./entities.js";
import { renderFirstPerson } from "./render.js";

const camera = { yaw: 0, pitch: 0, width: 65 };
type World = Readonly<Record<number, string | null>>;
const red = { "-4": "red_concrete" };
const player: EntityBox = { min: [-0.3, -1.6, -6.3], max: [0.3, 0.2, -5.7], color: [67, 211, 218] };

function frame(cells: World, entities: readonly EntityBox[] = [], timeOfDay = 6000) {
  const image = renderFirstPerson({
    eye: [0.5, 65.62, 0.5], timeOfDay, entities,
    block: (x, y, z) => x === 0 && y === 65 && z in cells ? cells[z] : "air",
  }, camera);
  const at = pixels(image);
  return { center: at(32, 18), above: at(32, 0) };
}

test("a forward block covers the centre pixel while sky remains above it", () => {
  const { center: [r, g, b, a], above } = frame(red);
  assert.ok(r > 2 * Math.max(g, b), `expected red terrain, got ${[r, g, b]}`);
  assert.equal(a, 255);
  assert.ok(above[0] < above[1] && above[1] < above[2], `expected blue sky, got ${above}`);
});

test("unloaded terrain and the 64-block radius hide what is beyond them", () => {
  const { center: sky } = frame({});
  assert.deepEqual(frame({ ...red, "-2": null }, [player]).center, sky);
  assert.deepEqual(frame({ "-66": "red_concrete" }).center, sky);
  assert.notDeepEqual(frame({ "-63": "red_concrete" }).center, sky);
});

test("an entity is visible through glass but occluded by an opaque block", () => {
  const { center: visible } = frame({}, [player]);
  assert.ok(visible[0] < 100 && visible[1] > 170, `expected a cyan player box, got ${visible}`);
  const { center: glass } = frame({ "-4": "glass" }, [player]);
  assert.notDeepEqual(glass, visible);
  assert.notDeepEqual(glass, frame({ "-4": "glass" }).center);
  assert.deepEqual(frame(red, [player]).center, frame(red).center);
});

test("the open sky gets darker at night", () => {
  const { above: day } = frame({});
  const { above: night } = frame({}, [], 18000);
  assert.ok(night[0] < day[0] && night[1] < day[1] && night[2] < day[2]);
});
