/**
 * A design drawn the way Litematica shows it layer by layer: one top-down grid
 * per height, north at the top and east to the right, one symbol per block
 * state. This is how a bot studies a build for ideas before writing its own.
 */
import type { Schematic } from "./format.js";

const SYMBOLS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#$%&*=?@^~<>!";
const EMPTY = ".";
/** Every block kind past the symbols runs out. */
const OTHER = "+";
const KEY_PROPERTIES = ["facing", "half", "type", "axis", "part"] as const;

export interface LayerView {
  readonly from_y: number;
  readonly to_y: number;
  readonly legend: { symbol: string; block: string; count: number }[];
  readonly layers: { y: number; rows: string[] }[];
  /** The next layer to ask for when the character budget stopped the drawing early, else null. */
  readonly next_from_y: number | null;
}

function stateKey(block: Schematic["blocks"][number]): string {
  const shown = KEY_PROPERTIES.filter((name) => block.properties[name] !== undefined).map(
    (name) => `${name}=${block.properties[name]}`,
  );
  return shown.length > 0 ? `${block.name}[${shown.join(",")}]` : block.name;
}

/** Layers `fromY` through `toY`, as many as fit in `maxChars` characters of grid. */
export function drawLayers(schematic: Schematic, fromY: number, toY: number, maxChars: number): LayerView {
  const counts = new Map<string, number>();
  for (const block of schematic.blocks) counts.set(stateKey(block), (counts.get(stateKey(block)) ?? 0) + 1);
  // Symbols go by frequency over the whole design, so a block keeps its symbol whichever layers are asked for.
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const symbolOf = new Map(ranked.map(([key], index) => [key, SYMBOLS[index] ?? OTHER]));
  const { x: width, z: length } = schematic.size;
  const top = Math.min(toY, schematic.size.y - 1);
  const bottom = Math.max(0, fromY);
  const grids = new Map<number, string[][]>();
  for (const block of schematic.blocks) {
    if (block.y < bottom || block.y > top) continue;
    let grid = grids.get(block.y);
    if (!grid) {
      grid = Array.from({ length }, () => Array<string>(width).fill(EMPTY));
      grids.set(block.y, grid);
    }
    grid[block.z]![block.x] = symbolOf.get(stateKey(block))!;
  }
  const layers: LayerView["layers"] = [];
  const used = new Set<string>();
  let chars = 0;
  let nextFromY: number | null = null;
  for (let y = bottom; y <= top; y += 1) {
    const cost = (width + 1) * length;
    if (layers.length > 0 && chars + cost > maxChars) {
      nextFromY = y;
      break;
    }
    chars += cost;
    const grid = grids.get(y) ?? Array.from({ length }, () => Array<string>(width).fill(EMPTY));
    const rows = grid.map((row) => row.join(""));
    for (const row of rows) for (const symbol of row) used.add(symbol);
    layers.push({ y, rows });
  }
  const legend = ranked
    .filter(([key]) => used.has(symbolOf.get(key)!))
    .map(([key, count]) => ({ symbol: symbolOf.get(key)!, block: key, count }));
  return { from_y: bottom, to_y: layers.at(-1)?.y ?? bottom, legend, layers, next_from_y: nextFromY };
}
