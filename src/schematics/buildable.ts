/**
 * What of a design the bots can build. The build process places the carried
 * item named like the block and sets a block's facing, half and axis; anything
 * else a design asks for is reported rather than silently approximated, so a
 * bot can tell a house it will reproduce from a farm whose redstone it cannot.
 */
import {
  BLOCK_AXES,
  BLOCK_HALVES,
  HORIZONTAL_FACINGS,
  type BlockOrientation,
} from "../world/block-orientation.js";
import type { SchematicBlock } from "./format.js";

export const SKIP_REASONS = ["unknown_block", "no_item", "second_half"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const SKIP_REASON_WORDS: Record<SkipReason, string> = {
  unknown_block: "not a block on this server's version",
  no_item: "no item of the same name to place (wall torches, redstone wire, crops, liquids)",
  second_half: "placed with the other half of its door, bed or tall plant",
};

export interface PlannedCell {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly blockName: string;
  readonly orientation?: BlockOrientation;
}

export interface BlockRegistry {
  readonly blocksByName: Readonly<Record<string, { readonly states?: readonly { readonly name: string }[] } | undefined>>;
  readonly itemsByName: Readonly<Record<string, unknown>>;
}

/** Properties the game works out from neighbours or play, which a builder need not set. */
const SETTLED = new Set([
  "north", "south", "east", "west", "up", "down", "shape", "waterlogged", "power", "powered", "lit",
  "distance", "persistent", "snowy", "attached", "occupied", "in_wall", "extended", "triggered",
  "enabled", "has_book", "has_record", "open", "short", "bottom", "age", "stage", "moisture",
]);

const isFacing = (value: string | undefined) => HORIZONTAL_FACINGS.some((facing) => facing === value);
const isHalf = (value: string | undefined) => BLOCK_HALVES.some((half) => half === value);
const isAxis = (value: string | undefined) => BLOCK_AXES.some((axis) => axis === value);

/** A property the placed block does not have, as after `replace` swaps stairs for planks, is not asked of it. */
function orientationOf(
  properties: SchematicBlock["properties"],
  states: readonly { readonly name: string }[],
): { orientation: BlockOrientation; dropped: string[] } {
  const orientation: { -readonly [K in keyof BlockOrientation]: BlockOrientation[K] } = {};
  const dropped: string[] = [];
  for (const [name, value] of Object.entries(properties)) {
    if (!states.some((state) => state.name === name)) continue;
    if (name === "facing" && isFacing(value)) orientation.facing = value as BlockOrientation["facing"];
    else if ((name === "half" || name === "type") && isHalf(value)) orientation.half = value as BlockOrientation["half"];
    else if (name === "axis" && isAxis(value)) orientation.axis = value as BlockOrientation["axis"];
    else if (name === "half" || name === "part") continue;
    else if (!SETTLED.has(name)) dropped.push(`${name}=${value}`);
  }
  return { orientation, dropped };
}

export interface CellPlan {
  readonly cells: PlannedCell[];
  readonly skipped: { block: string; reason: SkipReason; count: number }[];
  /** Block states the bots will place without, per block. */
  readonly dropped: { block: string; properties: string[] }[];
}

/** Sort a design's blocks into cells a build can place and blocks it must leave out. */
export function planCells(blocks: readonly SchematicBlock[], registry: BlockRegistry): CellPlan {
  const cells: PlannedCell[] = [];
  const skipped = new Map<string, { block: string; reason: SkipReason; count: number }>();
  const dropped = new Map<string, Set<string>>();
  const skip = (block: string, reason: SkipReason) => {
    const key = `${reason}:${block}`;
    const entry = skipped.get(key) ?? { block, reason, count: 0 };
    entry.count += 1;
    skipped.set(key, entry);
  };
  for (const block of blocks) {
    if (block.properties.half === "upper" || block.properties.part === "head") skip(block.name, "second_half");
    else if (registry.blocksByName[block.name] === undefined) skip(block.name, "unknown_block");
    else if (registry.itemsByName[block.name] === undefined) skip(block.name, "no_item");
    else {
      const { orientation, dropped: lost } = orientationOf(block.properties, registry.blocksByName[block.name]!.states ?? []);
      if (lost.length > 0) {
        const set = dropped.get(block.name) ?? new Set<string>();
        for (const property of lost) set.add(property.split("=")[0]!);
        dropped.set(block.name, set);
      }
      cells.push({
        x: block.x,
        y: block.y,
        z: block.z,
        blockName: block.name,
        ...(Object.keys(orientation).length > 0 && { orientation }),
      });
    }
  }
  return {
    cells,
    skipped: [...skipped.values()].sort((a, b) => b.count - a.count || a.block.localeCompare(b.block)),
    dropped: [...dropped]
      .map(([block, properties]) => ({ block, properties: [...properties].sort() }))
      .sort((a, b) => a.block.localeCompare(b.block)),
  };
}

/** How many of each block the cells need, most first. */
export function materials(cells: readonly PlannedCell[]): { block: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const cell of cells) counts.set(cell.blockName, (counts.get(cell.blockName) ?? 0) + 1);
  return [...counts]
    .map(([block, count]) => ({ block, count }))
    .sort((a, b) => b.count - a.count || a.block.localeCompare(b.block));
}
