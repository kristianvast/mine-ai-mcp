// Bake vanilla texture averages offline so the renderer needs no game assets at runtime.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

const version = "26.3";
const require = createRequire(import.meta.url);
const minecraftData: typeof import("minecraft-data") = require("minecraft-data");
type Color = readonly [number, number, number, number];
type Face = { readonly texture: string; readonly tintindex?: number };
type Texture = string | { readonly sprite: string };
type Model = {
  readonly parent?: string;
  readonly textures?: Readonly<Record<string, Texture>>;
  readonly elements?: readonly { readonly faces: Readonly<Record<string, Face>> }[];
};
type ModelChoice = { readonly model: string };
type Choice = ModelChoice | readonly ModelChoice[];
type BlockState = {
  readonly variants?: Readonly<Record<string, Choice>>;
  readonly multipart?: readonly { readonly apply: Choice }[];
};

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}

function averagePng(png: Buffer): Color {
  if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("Not a PNG");
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const depth = png[24], type = png[25];
  const channels = new Map([[0, 1], [2, 3], [3, 1], [4, 2], [6, 4]]).get(type);
  const packed = depth === 1 || depth === 2 || depth === 4;
  if (!channels || !width || !height || png[26] || png[27] || png[28] ||
      !(depth === 8 || (packed && (type === 0 || type === 3)))) {
    throw new Error("Unsupported PNG format");
  }
  const idat: Buffer[] = [];
  let palette: Buffer | undefined;
  let transparency: Buffer | undefined;
  for (let at = 8; at + 12 <= png.length;) {
    const length = png.readUInt32BE(at);
    const end = at + 8 + length;
    if (end + 4 > png.length) throw new Error("Truncated PNG chunk");
    const chunk = png.subarray(at + 8, end);
    const tag = png.toString("ascii", at + 4, at + 8);
    if (tag === "IDAT") idat.push(chunk);
    if (tag === "PLTE") palette = chunk;
    if (tag === "tRNS") transparency = chunk;
    if (tag === "IEND") break;
    at = end + 4;
  }
  const sampleMax = (1 << depth) - 1;
  const stride = Math.ceil(width * channels * depth / 8);
  const bpp = Math.ceil(channels * depth / 8);
  const expected = (stride + 1) * height;
  const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected });
  if (raw.length !== expected) throw new Error("Wrong PNG scanline size");
  let last = new Uint8Array(stride), row = new Uint8Array(stride);
  let red = 0, green = 0, blue = 0, alpha = 0, visible = 0;
  const transparentGray = type === 0 ? transparency?.readUInt16BE(0) : undefined;
  const transparentRgb = type === 2 && transparency &&
    [0, 2, 4].map((at) => transparency.readUInt16BE(at));
  for (let y = 0, p = 0; y < height; y++) {
    const filter = raw[p++];
    if (filter > 4) throw new Error("Unknown PNG filter");
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = last[i], c = i >= bpp ? last[i - bpp] : 0;
      const prediction = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b
        : filter === 3 ? (a + b) >>> 1 : paeth(a, b, c);
      row[i] = raw[p++] + prediction;
    }
    for (let x = 0; x < width; x++) {
      const i = x * channels;
      const sample = packed ? (row[x * depth >>> 3] >>> (8 - depth - (x * depth & 7))) & sampleMax : row[i];
      let r: number, g: number, b: number, a = 255;
      if (type === 3) {
        const index = sample * 3;
        if (!palette || index + 2 >= palette.length) throw new Error("Missing PNG palette entry");
        r = palette[index]; g = palette[index + 1]; b = palette[index + 2];
        a = transparency?.[sample] ?? 255;
      } else if (type === 0 || type === 4) {
        r = g = b = sample * 255 / sampleMax;
        a = type === 4 ? row[i + 1] : sample === transparentGray ? 0 : 255;
      } else {
        r = sample; g = row[i + 1]; b = row[i + 2];
        if (type === 6) a = row[i + 3];
        else if (transparentRgb && r === transparentRgb[0] && g === transparentRgb[1] && b === transparentRgb[2]) a = 0;
      }
      if (a > 0) { red += r; green += g; blue += b; visible++; }
      alpha += a;
    }
    [last, row] = [row, last];
  }
  return [Math.round(red / (visible || 1)), Math.round(green / (visible || 1)),
    Math.round(blue / (visible || 1)), Math.round(alpha / (width * height))];
}

function readAsset<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

function resolveTexture(textures: NonNullable<Model["textures"]>, reference: string): string | undefined {
  let value: Texture | undefined = reference;
  const seen = new Set<string>();
  while (value !== undefined) {
    const sprite: string = typeof value === "string" ? value : value.sprite;
    if (!sprite?.startsWith("#")) return sprite;
    if (seen.has(sprite)) return undefined;
    seen.add(sprite);
    value = textures[sprite.slice(1)];
  }
  return undefined;
}

function tint(name: string, color: Color): Color {
  const factor = name === "lily_pad" ? 0x208030
    : name === "spruce_leaves" ? 0x619961
    : name === "birch_leaves" ? 0x80a755
    : /^(cherry|azalea|flowering_azalea)_leaves$/.test(name) ? 0xffffff
    : name.endsWith("_leaves") ? 0x77ab2f
    : /grass|fern|vine|sugar_cane/.test(name) ? 0x91bd59
    : name === "redstone_wire" ? 0xb02020 : 0xffffff;
  return [Math.round(color[0] * (factor >> 16) / 255),
    Math.round(color[1] * (factor >> 8 & 255) / 255),
    Math.round(color[2] * (factor & 255) / 255), color[3]];
}

const topKeys = ["up", "top", "end", "all", "particle"];
const sideKeys = ["side", "north", "all", "particle", "south", "east", "west", "front", "end"];
const local = (id: string) => id.replace(/^minecraft:/, "");

function bake(assets: string): void {
  const models = new Map<string, Model | undefined>();
  const images = new Map<string, Color | undefined>();
  let skipped = 0;
  function model(id: string, parents = new Set<string>()): Model | undefined {
    if (models.has(id)) return models.get(id);
    if (parents.has(id)) throw new Error(`Model parent cycle at ${id}`);
    parents.add(id);
    const own = readAsset<Model>(join(assets, "models", `${local(id)}.json`));
    const parent = own?.parent && model(own.parent, parents);
    const merged = own && {
      textures: { ...(parent ? parent.textures : undefined), ...own.textures },
      elements: own.elements ?? (parent ? parent.elements : undefined),
    };
    models.set(id, merged);
    return merged;
  }
  function image(id: string): Color | undefined {
    if (!images.has(id)) {
      try {
        images.set(id, averagePng(readFileSync(join(assets, "textures", `${local(id)}.png`))));
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        skipped++;
        images.set(id, undefined);
      }
    }
    return images.get(id);
  }
  function faceColor(block: string, data: Model, top: boolean): Color | undefined {
    const textures = data.textures ?? {};
    const directions = top ? ["up"] : ["north", "south", "east", "west"];
    const elements = data.elements ?? [];
    const faces = directions.flatMap((dir) =>
      elements.flatMap((element) => element.faces[dir] ? [element.faces[dir]] : []));
    // Flat and crossed models may lack faces perpendicular to the requested direction.
    const tintFaces = faces.length ? faces : elements.flatMap((element) => Object.values(element.faces));
    const keys = top ? topKeys : sideKeys;
    const candidates = [
      ...keys.map((key) => `#${key}`),
      ...faces.map(({ texture }) => texture),
      ...Object.keys(textures).map((key) => `#${key}`),
      `block/${block}`,
    ];
    for (const reference of candidates) {
      const texture = resolveTexture(textures, reference);
      const color = texture && image(texture);
      if (!color) continue;
      const tinted = tintFaces.some((face) => (face.tintindex ?? -1) >= 0 &&
        resolveTexture(textures, face.texture) === texture);
      return tinted ? tint(block, color) : color;
    }
    return undefined;
  }
  const colors: Record<string, readonly [...Color, ...Color]> = {};
  const unresolved: string[] = [];
  const blocks = minecraftData(version).blocksArray.map(({ name }) => name).sort();
  for (const name of blocks) {
    if (name === "water") {
      const water: Color = [0x3f, 0x76, 0xe4, 170];
      colors[name] = [...water, ...water];
      continue;
    }
    const state = readAsset<BlockState>(join(assets, "blockstates", `${name}.json`));
    const choice = Object.values(state?.variants ?? {})[0] ?? state?.multipart?.[0]?.apply;
    const first = choice && ("model" in choice ? choice : choice[0]);
    const data = (first && model(first.model)) || {};
    const top = faceColor(name, data, true), side = faceColor(name, data, false);
    if (top && side) colors[name] = [...top, ...side];
    else if (top || side) {
      const color = top ?? side;
      if (color) colors[name] = [...color, ...color];
    } else unresolved.push(name);
  }
  const output = new URL("../../src/actions/view-screenshot/block-colors.json", import.meta.url);
  mkdirSync(new URL(".", output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(colors)}\n`);
  console.log(`Resolved ${blocks.length - unresolved.length}/${blocks.length}; unresolved ${unresolved.length}; skipped textures ${skipped}.`);
  console.log(`Unresolved: ${unresolved.join(", ") || "(none)"}`);
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response;
}

const temp = mkdtempSync(join(tmpdir(), "minecraft-block-colors-"));
try {
  const manifest = await download("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");
  const { versions } = await manifest.json() as { versions: readonly { id: string; url: string }[] };
  const entry = versions.find(({ id }) => id === version);
  if (!entry) throw new Error(`Minecraft ${version} not found in the official manifest`);
  const metadata = await download(entry.url);
  const { downloads: { client } } = await metadata.json() as {
    downloads: { client: { url: string; sha1: string } };
  };
  const bytes = Buffer.from(await (await download(client.url)).arrayBuffer());
  if (createHash("sha1").update(bytes).digest("hex") !== client.sha1) throw new Error("Client jar checksum mismatch");
  const jar = join(temp, "client.jar");
  writeFileSync(jar, bytes);
  execFileSync("unzip", ["-q", jar, "assets/minecraft/blockstates/*", "assets/minecraft/models/*",
    "assets/minecraft/textures/block/*", "-d", temp]);
  bake(join(temp, "assets/minecraft"));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
