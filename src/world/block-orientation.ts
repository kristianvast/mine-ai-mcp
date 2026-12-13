/**
 * Which way a placed block points, and how a player places it that way.
 *
 * Minecraft decides a block's orientation from the placement itself: stairs,
 * doors and gates face the way the player looks; furnaces, chests and the like
 * turn their front toward the player; a stair or trapdoor is upside down when
 * the upper half of a side face (or the underside of the block above) is
 * clicked; a slab's half follows the same rule; a log lies along the axis of
 * the face it is placed against. Builders that only named the block left all of
 * that to whichever face and look the bot happened to use, and the live roofs
 * of 12 December came out with their stairs pointing every way.
 */
import type { Position3 } from "../utils/index.js";

export const HORIZONTAL_FACINGS = ["north", "south", "east", "west"] as const;
export type HorizontalFacing = (typeof HORIZONTAL_FACINGS)[number];
export const BLOCK_HALVES = ["bottom", "top"] as const;
export type BlockHalf = (typeof BLOCK_HALVES)[number];
export const BLOCK_AXES = ["x", "y", "z"] as const;
export type BlockAxis = (typeof BLOCK_AXES)[number];

export interface BlockOrientation {
  readonly facing?: HorizontalFacing;
  readonly half?: BlockHalf;
  readonly axis?: BlockAxis;
}

const FACING_VECTORS: Record<HorizontalFacing, Position3> = {
  north: { x: 0, y: 0, z: -1 },
  south: { x: 0, y: 0, z: 1 },
  east: { x: 1, y: 0, z: 0 },
  west: { x: -1, y: 0, z: 0 },
};

/** Blocks whose front is turned toward the player who places them, so the player looks the opposite way. */
const FRONT_TOWARD_PLAYER =
  /(^|_)(furnace|smoker|chest|carved_pumpkin|jack_o_lantern|lectern|loom|stonecutter|beehive|bee_nest)$/;

/** The horizontal direction to look while placing `blockName` so it ends up facing `orientation.facing`. */
export function orientationLook(blockName: string, orientation: BlockOrientation | undefined): Position3 | undefined {
  if (!orientation?.facing) return undefined;
  const facing = FACING_VECTORS[orientation.facing];
  return FRONT_TOWARD_PLAYER.test(blockName) ? { x: -facing.x, y: 0, z: -facing.z } : facing;
}

/**
 * Whether a support at `offset` from the cell can give the requested half and
 * axis: a log lies along the face it is placed against, the top half needs a
 * side or the underside of the block above, and the bottom half a side or the
 * floor.
 */
export function allowsSupport(orientation: BlockOrientation | undefined, offset: Position3): boolean {
  if (orientation?.axis && offset[orientation.axis] === 0) return false;
  if (orientation?.half === "top" && offset.y < 0) return false;
  if (orientation?.half === "bottom" && offset.y > 0) return false;
  return true;
}

interface PropertiedBlock {
  readonly getProperties?: () => Readonly<Record<string, unknown>>;
}

/** A stair or trapdoor names its half `half`; a slab names it `type`, which can also be `double`. */
function observedHalf(properties: Readonly<Record<string, unknown>>): unknown {
  return properties.half === "top" || properties.half === "bottom" ? properties.half : properties.type;
}

export function matchesOrientation(block: PropertiedBlock, orientation: BlockOrientation | undefined): boolean {
  if (!orientation) return true;
  const properties = block.getProperties?.() ?? {};
  return (
    (orientation.facing === undefined || properties.facing === orientation.facing) &&
    (orientation.half === undefined || observedHalf(properties) === orientation.half) &&
    (orientation.axis === undefined || properties.axis === orientation.axis)
  );
}

/** "facing east, top half" for the orientation properties a block reports, as far as an orientation asks about them. */
export function describeObservedOrientation(block: PropertiedBlock, orientation: BlockOrientation): string {
  const properties = block.getProperties?.() ?? {};
  return [
    orientation.facing !== undefined ? `facing ${String(properties.facing)}` : null,
    orientation.half !== undefined ? `${String(observedHalf(properties))} half` : null,
    orientation.axis !== undefined ? `along ${String(properties.axis)}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
}

/** The block-state property each requested orientation field needs, for refusing a block that has none. */
export function missingOrientationProperty(
  states: readonly { readonly name: string; readonly values?: readonly unknown[] }[],
  orientation: BlockOrientation,
): string | null {
  const has = (name: string, value: string) => states.some((state) => state.name === name && (state.values ?? []).includes(value));
  if (orientation.facing && !has("facing", orientation.facing)) return "facing";
  if (orientation.half && !has("half", orientation.half) && !has("type", orientation.half)) return "half";
  if (orientation.axis && !has("axis", orientation.axis)) return "axis";
  return null;
}
