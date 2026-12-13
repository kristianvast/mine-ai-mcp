/**
 * Turning a design around and putting it somewhere. Rotation is clockwise seen
 * from above, as Litematica and WorldEdit rotate, and mirroring flips east and
 * west before any rotation. Direction-valued properties turn with the cells so
 * a stair still faces out of the roof it belongs to.
 */
import type { Schematic, SchematicBlock } from "./format.js";

export const ROTATIONS = [0, 90, 180, 270] as const;
export type Rotation = (typeof ROTATIONS)[number];

export interface Placement {
  /** Where the placed build's lowest north-west corner goes. */
  readonly origin: { readonly x: number; readonly y: number; readonly z: number };
  readonly rotation: Rotation;
  readonly mirror: boolean;
}

const CLOCKWISE = ["north", "east", "south", "west"] as const;

function turnFacing(facing: string, quarterTurns: number, mirror: boolean): string {
  const mirrored = mirror && (facing === "east" || facing === "west") ? (facing === "east" ? "west" : "east") : facing;
  const index = CLOCKWISE.indexOf(mirrored as (typeof CLOCKWISE)[number]);
  return index < 0 ? mirrored : CLOCKWISE[(index + quarterTurns) % 4]!;
}

function turnProperties(properties: SchematicBlock["properties"], quarterTurns: number, mirror: boolean) {
  const turned: Record<string, string> = { ...properties };
  if (properties.facing !== undefined) turned.facing = turnFacing(properties.facing, quarterTurns, mirror);
  if (quarterTurns % 2 === 1 && (properties.axis === "x" || properties.axis === "z")) {
    turned.axis = properties.axis === "x" ? "z" : "x";
  }
  return turned;
}

/** The size a design occupies once rotated. */
export function placedSize(size: Schematic["size"], rotation: Rotation): Schematic["size"] {
  return rotation % 180 === 0 ? size : { x: size.z, y: size.y, z: size.x };
}

/** Every block at its absolute position, turned and mirrored as the placement asks. */
export function placeBlocks(schematic: Schematic, placement: Placement): SchematicBlock[] {
  const quarterTurns = placement.rotation / 90;
  return schematic.blocks.map((block) => {
    let x = placement.mirror ? schematic.size.x - 1 - block.x : block.x;
    let z = block.z;
    let width = schematic.size.x;
    let length = schematic.size.z;
    for (let turn = 0; turn < quarterTurns; turn += 1) {
      // A clockwise quarter turn sends north (-z) to east (+x), kept inside the positive box.
      [x, z] = [length - 1 - z, x];
      [width, length] = [length, width];
    }
    return {
      x: placement.origin.x + x,
      y: placement.origin.y + block.y,
      z: placement.origin.z + z,
      name: block.name,
      properties: turnProperties(block.properties, quarterTurns, placement.mirror),
    };
  });
}
