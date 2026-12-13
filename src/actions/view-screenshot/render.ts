// Project a local block volume into flat-colour inspection views without a game client.
import { readFileSync } from "node:fs";
import { encodePng } from "./png.js";

export type ScreenshotView = "iso_ne" | "iso_nw" | "iso_se" | "iso_sw" | "top" | "north" | "south" | "east" | "west";
export const SCREENSHOT_VIEWS: readonly ScreenshotView[] = [
  "iso_ne", "iso_nw", "iso_se", "iso_sw", "top", "north", "south", "east", "west",
];
/** The camera position and visible sides in each view. */
export const VIEW_DESCRIPTIONS: Readonly<Record<ScreenshotView, string>> = {
  iso_ne: "Camera above the north-east corner looking south-west; the east face is on the left and the north face on the right.",
  iso_nw: "Camera above the north-west corner looking south-east; the north face is on the left and the west face on the right.",
  iso_se: "Camera above the south-east corner looking north-west; the south face is on the left and the east face on the right.",
  iso_sw: "Camera above the south-west corner looking north-east; the west face is on the left and the south face on the right.",
  top: "Camera directly above looking down at top faces, with north at the top and east on the right.",
  north: "Camera north of the scene looking south at north faces, with east on the left.",
  south: "Camera south of the scene looking north at south faces, with west on the left.",
  east: "Camera east of the scene looking west at east faces, with south on the left.",
  west: "Camera west of the scene looking east at west faces, with north on the left.",
};

export interface VoxelCell {
  readonly name: string;
  /** Block-local union bounds; null renders as a small centered post in isometric views. */
  readonly box: readonly [number, number, number, number, number, number] | null;
}
export interface VoxelScene {
  readonly size: { readonly x: number; readonly y: number; readonly z: number };
  cell(x: number, y: number, z: number): VoxelCell;
}
export interface RenderedImage {
  readonly width: number;
  readonly height: number;
  readonly png: Uint8Array;
}

type Color = readonly [number, number, number, number];
type Colors = readonly [...Color, ...Color];
const colors: Readonly<Record<string, Colors>> = JSON.parse(readFileSync(new URL("./block-colors.json", import.meta.url), "utf8"));
const empty = new Set(["air", "cave_air", "void_air", "unloaded"]);
const post = [0.35, 0, 0.35, 0.65, 0.6, 0.65] as const;

function colorFor(name: string, fallbacks: Map<string, Colors>): Colors {
  if (Object.hasOwn(colors, name)) return colors[name];
  const cached = fallbacks.get(name);
  if (cached) return cached;
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619);
  const r = 76 + (hash & 127), g = 76 + (hash >>> 8 & 127), b = 76 + (hash >>> 16 & 127);
  const color: Colors = [r, g, b, 255, r, g, b, 255];
  fallbacks.set(name, color);
  return color;
}

function canvas(spanX: number, spanY: number, limit: number) {
  const scale = Math.min(48, limit / (Math.max(spanX, spanY, 1) + 0.72));
  const width = Math.max(1, Math.min(limit, Math.ceil((spanX + 0.72) * scale)));
  const height = Math.max(1, Math.min(limit, Math.ceil((spanY + 0.72) * scale)));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const t = y / Math.max(1, height - 1);
    const r = Math.round(191 + 51 * t), g = Math.round(219 + 28 * t), b = Math.round(244 + 8 * t);
    for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return { width, height, rgba, scale, left: (width - spanX * scale) / 2, top: (height - spanY * scale) / 2 };
}
type Canvas = ReturnType<typeof canvas>;

const isoCorners = { iso_ne: [1, -1], iso_nw: [-1, -1], iso_se: [1, 1], iso_sw: [-1, 1] } as const;
type IsoView = keyof typeof isoCorners;
type FlatView = Exclude<ScreenshotView, IsoView>;
function isIso(view: ScreenshotView): view is IsoView {
  return Object.hasOwn(isoCorners, view);
}

type Point = readonly [number, number];
/** Rasterize one projected parallelogram with an inset, roughly one-pixel outline. */
function face(image: Canvas, [p, q, r]: readonly [Point, Point, Point], color: Color, shade: number): void {
  const [x, y] = p, ux = q[0] - x, uy = q[1] - y, vx = r[0] - x, vy = r[1] - y;
  const det = ux * vy - uy * vx;
  if (det === 0 || color[3] === 0) return;
  const epsilon = 1e-8;
  const minX = Math.max(0, Math.ceil(x + Math.min(0, ux) + Math.min(0, vx) - 0.5 - epsilon));
  const maxX = Math.min(image.width, 1 + Math.floor(x + Math.max(0, ux) + Math.max(0, vx) - 0.5 + epsilon));
  const minY = Math.max(0, Math.ceil(y + Math.min(0, uy) + Math.min(0, vy) - 0.5 - epsilon));
  const maxY = Math.min(image.height, 1 + Math.floor(y + Math.max(0, uy) + Math.max(0, vy) - 0.5 + epsilon));
  const inset = Math.min(0.65, image.scale * 0.085);
  const edgeU = inset * Math.hypot(vx, vy) / Math.abs(det);
  const edgeV = inset * Math.hypot(ux, uy) / Math.abs(det);
  const [red, green, blue, alpha] = color;
  const a = alpha / 255, rest = 1 - a, amount = shade * a;
  const du = vy / det, dv = -uy / det;
  // Give shared edges to the same side in screen space, regardless of vertex order.
  const uBias = du > 0 || (du === 0 && -vx / det > 0) ? epsilon : -epsilon;
  const vBias = dv > 0 || (dv === 0 && ux / det > 0) ? epsilon : -epsilon;
  const { rgba, width } = image;
  for (let py = minY; py < maxY; py++) {
    const dy = py + 0.5 - y, dx = minX + 0.5 - x;
    let u = (dx * vy - dy * vx) / det + uBias, v = (dy * ux - dx * uy) / det + vBias;
    for (let px = minX, i = (py * width + px) * 4; px < maxX; px++, i += 4, u += du, v += dv) {
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const factor = (u < edgeU || u > 1 - edgeU || v < edgeV || v > 1 - edgeV) ? amount * 0.76 : amount;
      rgba[i] = Math.round(red * factor + rgba[i] * rest);
      rgba[i + 1] = Math.round(green * factor + rgba[i + 1] * rest);
      rgba[i + 2] = Math.round(blue * factor + rgba[i + 2] * rest);
    }
  }
}

function renderIso(scene: VoxelScene, view: IsoView, limit: number): Canvas {
  const { x: nx, y: ny, z: nz } = scene.size;
  const [sx, sz] = isoCorners[view];
  const image = canvas(nx + nz, ny + (nx + nz) / 2, limit);
  const { scale, left, top } = image;
  const project = (x: number, y: number, z: number): Point => [
    left + (sz * x - sx * z + (sz < 0 ? nx : 0) + (sx > 0 ? nz : 0)) * scale,
    top + (ny - y + ((sx > 0 ? x : nx - x) + (sz > 0 ? z : nz - z)) / 2) * scale,
  ];
  const fallbacks = new Map<string, Colors>();
  const index = (x: number, y: number, z: number) => (y * nz + z) * nx + x;
  const opaque = new Uint8Array(nx * ny * nz);
  const names: string[] = new Array(nx * ny * nz);
  // A face is hidden behind a full opaque cube, and between two cells of the same block (water in water, glass in glass).
  const hidden = (x: number, y: number, z: number, name: string) =>
    x >= 0 && x < nx && y < ny && z >= 0 && z < nz && (opaque[index(x, y, z)] === 1 || names[index(x, y, z)] === name);
  type Block = { readonly x: number; readonly y: number; readonly z: number;
    readonly name: string; readonly box: NonNullable<VoxelCell["box"]>; readonly color: Colors };
  // Bucket by depth along the view ray; cells on the same layer cannot overlap in their interiors.
  const layers: Block[][] = Array.from({ length: nx + ny + nz }, () => []);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const cell = scene.cell(x, y, z);
    if (empty.has(cell.name)) continue;
    names[index(x, y, z)] = cell.name;
    const box = cell.box ?? post, color = colorFor(cell.name, fallbacks);
    if (color[3] === 255 && color[7] === 255 &&
        box[0] === 0 && box[1] === 0 && box[2] === 0 && box[3] === 1 && box[4] === 1 && box[5] === 1) {
      opaque[index(x, y, z)] = 1;
    }
    layers[y + (sx > 0 ? x : nx - 1 - x) + (sz > 0 ? z : nz - 1 - z)].push({ x, y, z, name: cell.name, box, color });
  }
  for (const layer of layers) for (const { x, y, z, name, box, color } of layer) {
    const [a, b, c, d, e, f] = box;
    const side: Color = [color[4], color[5], color[6], color[7]];
    const xx = x + (sx > 0 ? d : a), zz = z + (sz > 0 ? f : c);
    const nextX = x + sx, nextZ = z + sz;
    if (!((sx > 0 ? d === 1 : a === 0) && hidden(nextX, y, z, name))) {
      face(image, [project(xx, y + b, z + c), project(xx, y + e, z + c), project(xx, y + b, z + f)], side, 0.66);
    }
    if (!((sz > 0 ? f === 1 : c === 0) && hidden(x, y, nextZ, name))) {
      face(image, [project(x + a, y + b, zz), project(x + a, y + e, zz), project(x + d, y + b, zz)], side, 0.82);
    }
    if (!((e === 1 && hidden(x, y + 1, z, name)) || names[index(x, y + 1, z)] === name)) {
      face(image, [project(x + a, y + e, z + c), project(x + d, y + e, z + c), project(x + a, y + e, z + f)],
        [color[0], color[1], color[2], color[3]], 1);
    }
  }
  return image;
}

function renderFlat(scene: VoxelScene, view: FlatView, limit: number): Canvas {
  const { x: nx, y: ny, z: nz } = scene.size;
  const rays = {
    top:   [nx, nz, ny, (u: number, v: number, d: number) => scene.cell(u, ny - 1 - d, v)],
    north: [nx, ny, nz, (u: number, v: number, d: number) => scene.cell(nx - 1 - u, ny - 1 - v, d)],
    south: [nx, ny, nz, (u: number, v: number, d: number) => scene.cell(u, ny - 1 - v, nz - 1 - d)],
    east:  [nz, ny, nx, (u: number, v: number, d: number) => scene.cell(nx - 1 - d, ny - 1 - v, nz - 1 - u)],
    west:  [nz, ny, nx, (u: number, v: number, d: number) => scene.cell(d, ny - 1 - v, u)],
  } as const;
  const [cols, rows, depth, at] = rays[view];
  const image = canvas(cols, rows, limit);
  const { rgba, width, left, top, scale } = image;
  const fallbacks = new Map<string, Colors>();
  const channel = view === "top" ? 0 : 4;
  for (let v = 0; v < rows; v++) {
    const y0 = Math.ceil(top + v * scale - 0.5), y1 = Math.ceil(top + (v + 1) * scale - 0.5);
    if (y0 === y1) continue;
    for (let u = 0; u < cols; u++) {
      const x0 = Math.ceil(left + u * scale - 0.5), x1 = Math.ceil(left + (u + 1) * scale - 0.5);
      if (x0 === x1) continue;
      let r = 0, g = 0, b = 0, rest = 1;
      for (let d = 0; d < depth && rest > 1 / 255; d++) {
        const { name } = at(u, v, d);
        if (empty.has(name)) continue;
        const color = colorFor(name, fallbacks);
        const a = color[channel + 3] / 255;
        const shade = 1 - (view === "top" ? 0.28 : 0.40) * d / Math.max(1, depth - 1);
        const weight = rest * a * shade;
        r += color[channel] * weight; g += color[channel + 1] * weight; b += color[channel + 2] * weight;
        rest *= 1 - a;
      }
      if (rest === 1) continue;
      for (let y = y0; y < y1; y++) for (let px = x0, i = (y * width + px) * 4; px < x1; px++, i += 4) {
        rgba[i] = Math.round(r + rgba[i] * rest);
        rgba[i + 1] = Math.round(g + rgba[i + 1] * rest);
        rgba[i + 2] = Math.round(b + rgba[i + 2] * rest);
      }
    }
  }
  return image;
}

export function renderView(scene: VoxelScene, view: ScreenshotView, options?: { readonly maxSize?: number }): RenderedImage {
  const limit = Math.floor(options?.maxSize ?? 1024);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("maxSize must be a positive finite pixel limit");
  const { width, height, rgba } = isIso(view) ? renderIso(scene, view, limit) : renderFlat(scene, view, limit);
  return { width, height, png: encodePng(width, height, rgba) };
}
