/**
 * Community schematic files, read into one shape.
 *
 * Builders share designs in three formats that all wrap NBT: Litematica's
 * `.litematic` (one or more regions whose block states are packed tightly into
 * longs), Sponge's `.schem` used by WorldEdit (palette indices as varints), and
 * the vanilla structure block's `.nbt` (an explicit list of positioned blocks).
 * Each is read into cells relative to the build's lowest north-west corner, so
 * nothing downstream knows which tool exported a design. Files are untrusted:
 * their shape is checked here and a malformed one is refused with the reason.
 */
import { extname } from "node:path";
import nbt from "prismarine-nbt";
import { z } from "zod";

export interface SchematicBlock {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Registry name without the `minecraft:` namespace; other namespaces are kept so a modded block reads as unknown. */
  readonly name: string;
  readonly properties: Readonly<Record<string, string>>;
}

export interface Schematic {
  readonly size: { readonly x: number; readonly y: number; readonly z: number };
  /** Every non-empty cell; air and structure voids are left out. */
  readonly blocks: readonly SchematicBlock[];
}

export const SCHEMATIC_EXTENSIONS = [".litematic", ".schem", ".nbt"] as const;

/** A design larger than this is refused before its cells are expanded; a large farm is a few hundred thousand. */
export const MAX_SCHEMATIC_VOLUME = 4_000_000;

const EMPTY = new Set(["air", "cave_air", "void_air", "structure_void"]);

const int = z.number().int();
const xyz = z.object({ x: int, y: int, z: int });
const properties = z.record(z.string(), z.string());
const paletteEntry = z.object({ Name: z.string().min(1), Properties: properties.optional() });
type PaletteEntry = z.output<typeof paletteEntry>;

const litematicSchema = z.object({
  Regions: z.record(
    z.string(),
    z.object({
      Position: xyz,
      Size: xyz,
      BlockStatePalette: z.array(paletteEntry).min(1),
      BlockStates: z.array(z.tuple([int, int])),
    }),
  ),
});

const spongeBlocks = z.object({ Palette: z.record(z.string(), int), Data: z.array(int) });
const spongeSize = z.object({ Width: int, Height: int, Length: int });
const spongeV3Schema = z.object({ Schematic: spongeSize.extend({ Blocks: spongeBlocks }) });
const spongeV2Schema = spongeSize.extend({ Palette: z.record(z.string(), int), BlockData: z.array(int) });

const structureSchema = z.object({
  size: z.tuple([int, int, int]),
  palette: z.array(paletteEntry).optional(),
  palettes: z.array(z.array(paletteEntry)).optional(),
  blocks: z.array(z.object({ pos: z.tuple([int, int, int]), state: int })),
});

function registryName(name: string): string {
  return name.replace(/^minecraft:/u, "");
}

/** `minecraft:oak_stairs[facing=north,half=bottom]`, as Sponge palettes name a state. */
function parseStateString(state: string): PaletteEntry {
  const match = /^([^[\]]+)(?:\[(.*)\])?$/u.exec(state);
  if (!match) throw new Error(`Unreadable block state ${JSON.stringify(state)}.`);
  const parsed: Record<string, string> = {};
  for (const pair of (match[2] ?? "").split(",").filter(Boolean)) {
    const [key, value] = pair.split("=");
    if (!key || value === undefined) throw new Error(`Unreadable block state ${JSON.stringify(state)}.`);
    parsed[key] = value;
  }
  return { Name: match[1]!, Properties: parsed };
}

function checkVolume(x: number, y: number, z: number): void {
  if (x <= 0 || y <= 0 || z <= 0) throw new Error(`The schematic has an empty size ${x}x${y}x${z}.`);
  if (x * y * z > MAX_SCHEMATIC_VOLUME) {
    throw new Error(`The schematic is ${x}x${y}x${z}, more than ${MAX_SCHEMATIC_VOLUME} cells.`);
  }
}

/** Litematica's bit array: entries of `bits` bits laid end to end across 64-bit words, spanning word boundaries. */
function unpackTight(longs: readonly (readonly [number, number])[], bits: number, count: number): number[] {
  if (longs.length * 64 < count * bits) throw new Error("The schematic's block states are shorter than its size.");
  const words = longs.map(([high, low]) => (BigInt(high >>> 0) << 32n) | BigInt(low >>> 0));
  const mask = (1n << BigInt(bits)) - 1n;
  const values: number[] = new Array(count);
  for (let index = 0; index < count; index += 1) {
    const start = index * bits;
    const word = Math.floor(start / 64);
    const offset = start % 64;
    let value = words[word]! >> BigInt(offset);
    if (offset + bits > 64) value |= words[word + 1]! << BigInt(64 - offset);
    values[index] = Number(value & mask);
  }
  return values;
}

interface RawBlock {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly state: PaletteEntry;
}

function readLitematic(root: unknown): RawBlock[] {
  const { Regions } = litematicSchema.parse(root);
  const blocks: RawBlock[] = [];
  for (const [name, region] of Object.entries(Regions)) {
    const size = { x: Math.abs(region.Size.x), y: Math.abs(region.Size.y), z: Math.abs(region.Size.z) };
    checkVolume(size.x, size.y, size.z);
    // A negative size grows the region from its position toward lower coordinates.
    const corner = (axis: "x" | "y" | "z") => region.Position[axis] + (region.Size[axis] < 0 ? region.Size[axis] + 1 : 0);
    const palette = region.BlockStatePalette;
    const bits = Math.max(2, 32 - Math.clz32(palette.length - 1));
    const states = unpackTight(region.BlockStates, bits, size.x * size.y * size.z);
    states.forEach((id, index) => {
      const state = palette[id];
      if (!state) throw new Error(`Region ${name} names palette entry ${id} of ${palette.length}.`);
      const x = index % size.x;
      const z = Math.floor(index / size.x) % size.z;
      const y = Math.floor(index / (size.x * size.z));
      blocks.push({ x: corner("x") + x, y: corner("y") + y, z: corner("z") + z, state });
    });
  }
  return blocks;
}

function readSponge(root: unknown): RawBlock[] {
  const v3 = spongeV3Schema.safeParse(root);
  const { Width, Height, Length, palette, data } = v3.success
    ? { ...v3.data.Schematic, palette: v3.data.Schematic.Blocks.Palette, data: v3.data.Schematic.Blocks.Data }
    : (() => {
        const v2 = spongeV2Schema.parse(root);
        return { ...v2, palette: v2.Palette, data: v2.BlockData };
      })();
  // Sizes are unsigned shorts stored in signed tags.
  const [width, height, length] = [Width & 0xffff, Height & 0xffff, Length & 0xffff];
  checkVolume(width, height, length);
  const states = new Map<number, PaletteEntry>();
  for (const [state, id] of Object.entries(palette)) states.set(id, parseStateString(state));
  const blocks: RawBlock[] = [];
  let index = 0;
  for (let at = 0; at < data.length; ) {
    let id = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= data.length || shift > 28) throw new Error("The schematic's block data ends inside a varint.");
      const byte = data[at++]! & 0xff;
      id |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
    }
    const state = states.get(id);
    if (!state) throw new Error(`The schematic names palette entry ${id}, which its palette lacks.`);
    const x = index % width;
    const z = Math.floor(index / width) % length;
    const y = Math.floor(index / (width * length));
    blocks.push({ x, y, z, state });
    index += 1;
  }
  if (index !== width * height * length) {
    throw new Error(`The schematic holds ${index} cells for a ${width}x${height}x${length} size.`);
  }
  return blocks;
}

function readStructure(root: unknown): RawBlock[] {
  const structure = structureSchema.parse(root);
  checkVolume(...structure.size);
  const palette = structure.palette ?? structure.palettes?.[0];
  if (!palette) throw new Error("The structure file has no palette.");
  return structure.blocks.map(({ pos: [x, y, z], state: id }) => {
    const state = palette[id];
    if (!state) throw new Error(`The structure names palette entry ${id} of ${palette.length}.`);
    return { x, y, z, state };
  });
}

const READERS: Record<(typeof SCHEMATIC_EXTENSIONS)[number], (root: unknown) => RawBlock[]> = {
  ".litematic": readLitematic,
  ".schem": readSponge,
  ".nbt": readStructure,
};

/** Read one schematic file's bytes, gzipped or not, choosing the format by its extension. */
export async function readSchematic(bytes: Buffer, fileName: string): Promise<Schematic> {
  const extension = extname(fileName).toLowerCase();
  const reader = READERS[extension as keyof typeof READERS];
  if (!reader) {
    throw new Error(
      extension === ".schematic"
        ? "Legacy .schematic files use block ids from before 1.13; re-export it as .litematic or .schem."
        : `${fileName} is not a ${SCHEMATIC_EXTENSIONS.join(", ")} file.`,
    );
  }
  const { parsed } = await nbt.parse(bytes);
  const raw = reader(nbt.simplify(parsed)).filter((block) => !EMPTY.has(registryName(block.state.Name)));
  if (raw.length === 0) return { size: { x: 0, y: 0, z: 0 }, blocks: [] };
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const block of raw) {
    for (const axis of ["x", "y", "z"] as const) {
      min[axis] = Math.min(min[axis], block[axis]);
      max[axis] = Math.max(max[axis], block[axis]);
    }
  }
  return {
    size: { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 },
    blocks: raw.map(({ x, y, z, state }) => ({
      x: x - min.x,
      y: y - min.y,
      z: z - min.z,
      name: registryName(state.Name),
      properties: state.Properties ?? {},
    })),
  };
}
