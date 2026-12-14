import { colorFor, type Colors } from "../view-screenshot/block-colors.js";
import { encodePng } from "../view-screenshot/png.js";
import { cameraBasis, entityHit, entitySpans, type EntityBox, type Vector } from "./entities.js";

export const VIEW_DISTANCE = 64;
const CACHE_SIDE = 2 * VIEW_DISTANCE + 1;
const UNLOADED = 1, AIR = 2;
const EMPTY = new Set(["air", "cave_air", "void_air"]);

type Scene = {
  readonly eye: Vector;
  readonly timeOfDay: number;
  readonly entities: readonly EntityBox[];
  block(x: number, y: number, z: number): string | null;
};
type View = { readonly yaw: number; readonly pitch: number; readonly width: number };
type Material = { readonly colors: Colors; readonly opacity: number };

function voxelCache(eye: Vector, block: Scene["block"]) {
  const [ox, oy, oz] = eye.map((axis) => Math.floor(axis) - VIEW_DISTANCE);
  // Every cell a ray can visit fits inside this cube. A zero slot has not been sampled yet.
  const cells = new Uint16Array(CACHE_SIDE ** 3);
  const ids = new Map<string, number>();
  const materials: Material[] = [];
  const fallbacks = new Map<string, Colors>();
  return {
    materials,
    at(x: number, y: number, z: number): number {
      const key = ((y - oy) * CACHE_SIDE + z - oz) * CACHE_SIDE + x - ox;
      const cached = cells[key];
      if (cached !== 0) return cached;
      const name = block(x, y, z);
      if (name === null) return (cells[key] = UNLOADED);
      if (EMPTY.has(name)) return (cells[key] = AIR);
      let id = ids.get(name);
      if (id === undefined) {
        id = materials.length + AIR + 1;
        const opacity = name === "water" ? 0.32 : name === "tinted_glass" ? 0.55
          : /(?:^|_)glass(?:_pane)?$/.test(name) ? 0.22 : 1;
        ids.set(name, id);
        materials.push({ colors: colorFor(name, fallbacks), opacity });
      }
      return (cells[key] = id);
    },
  };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function trace(
  { eye, voxels, daylight }: { readonly eye: Vector; readonly voxels: ReturnType<typeof voxelCache>; readonly daylight: number },
  [dx, dy, dz]: Vector,
  entity: ReturnType<typeof entityHit>,
): Vector {
  const [ox, oy, oz] = eye;
  let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
  const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
  const ax = Math.abs(1 / dx), ay = Math.abs(1 / dy), az = Math.abs(1 / dz);
  let tx = dx === 0 ? Infinity : (sx > 0 ? x + 1 - ox : ox - x) * ax;
  let ty = dy === 0 ? Infinity : (sy > 0 ? y + 1 - oy : oy - y) * ay;
  let tz = dz === 0 ? Infinity : (sz > 0 ? z + 1 - oz : oz - z) * az;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz), limit = VIEW_DISTANCE / length;
  const elevation = Math.max(0, dy / length);
  const skyR = mix(27 - 17 * elevation, 186 - 115 * elevation, daylight);
  const skyG = mix(32 - 19 * elevation, 215 - 68 * elevation, daylight);
  const skyB = mix(56 - 19 * elevation, 247 - 12 * elevation, daylight);
  let r = 0, g = 0, b = 0, remaining = 1;
  let depth = 0, previous = AIR, channel = 4, shade = 0.82;
  while (depth < limit) {
    const id = voxels.at(x, y, z);
    if (id === UNLOADED) break;
    if (id !== AIR && id !== previous) {
      const { colors, opacity } = voxels.materials[id - AIR - 1];
      const fog = 0.85 * (depth / limit) ** 2;
      const weight = remaining * opacity;
      r += weight * mix(colors[channel] * shade, skyR, fog);
      g += weight * mix(colors[channel + 1] * shade, skyG, fog);
      b += weight * mix(colors[channel + 2] * shade, skyB, fog);
      remaining *= 1 - opacity;
      if (remaining < 1 / 255) break;
    }

    const next = Math.min(tx, ty, tz);
    if (entity && entity.depth < Math.min(next, limit)) {
      const fog = 0.85 * (entity.depth / limit) ** 2;
      r += remaining * mix(entity.color[0], skyR, fog);
      g += remaining * mix(entity.color[1], skyG, fog);
      b += remaining * mix(entity.color[2], skyB, fog);
      remaining = 0;
      break;
    }
    // At an edge or corner, advance all tied axes rather than sampling zero-width cells.
    channel = 4;
    if (tx === next) { x += sx; tx += ax; shade = 0.66; }
    if (tz === next) { z += sz; tz += az; shade = 0.82; }
    if (ty === next) {
      y += sy;
      ty += ay;
      if (sy < 0) { channel = 0; shade = 1; }
      else shade = 0.54;
    }
    depth = next;
    previous = id;
  }
  return [r + remaining * skyR, g + remaining * skyG, b + remaining * skyB];
}

export function renderFirstPerson(scene: Scene, { yaw, pitch, width }: View) {
  const height = Math.round(width * 9 / 16);
  const camera = cameraBasis(yaw, pitch, width);
  const { forward, right, up, focal } = camera;
  const rows = entitySpans(scene.entities, camera, { width, height });
  const rgba = new Uint8ClampedArray(width * height * 4);
  const sun = Math.cos((scene.timeOfDay - 6000) * Math.PI / 12000);
  const context = { eye: scene.eye, voxels: voxelCache(scene.eye, scene.block), daylight: Math.max(0, Math.min(1, 0.5 + sun * 1.5)) };
  for (let y = 0, i = 0; y < height; y++) {
    const v = (height / 2 - y - 0.5) / focal;
    const fx = forward[0] + v * up[0], fy = forward[1] + v * up[1], fz = forward[2] + v * up[2];
    for (let x = 0; x < width; x++, i += 4) {
      const u = (x + 0.5 - width / 2) / focal;
      const direction: Vector = [fx + u * right[0], fy, fz + u * right[2]];
      const entity = rows[y].length ? entityHit(rows[y], x, direction) : undefined;
      const [r, g, b] = trace(context, direction, entity);
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return { width, height, png: encodePng(width, height, new Uint8Array(rgba.buffer)) };
}
