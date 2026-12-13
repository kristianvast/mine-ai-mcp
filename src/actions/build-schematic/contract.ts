import { z } from "zod";
import { ROTATIONS, schematicNameSchema, SKIP_REASONS } from "../../schematics/index.js";
import { MAX_STRUCTURE_CELLS, structureAuditSchema } from "../build-structure/contract.js";
import { registryNameSchema } from "../registry-name.js";

export const BUILD_SCHEMATIC = "build_schematic" as const;

/** A whole build in one request; a larger design is built a range of layers at a time. */
export const MAX_SCHEMATIC_BUILD_CELLS = 8 * MAX_STRUCTURE_CELLS;

export const BUILD_SCHEMATIC_DESCRIPTION =
  "Build a library build from list_schematics, exactly or adapted. origin is where the placed build's lowest " +
  "north-west corner goes; rotation turns it clockwise seen from above, and mirror flips east and west first. replace " +
  "swaps blocks (stone_bricks for cobblestone, say), skip leaves blocks out, and from_y and to_y build only some of " +
  "its layers, each at its own height above origin. Blocks the bots cannot place are left out and reported. Builds " +
  `lowest first in batches of up to ${MAX_STRUCTURE_CELLS} cells with the build_structure builder, stopping at the ` +
  `first batch it cannot finish, at most ${MAX_SCHEMATIC_BUILD_CELLS} cells per request. Sending the same request ` +
  "again resumes it.";

const coordinate = (axis: string) => z.number().int().safe().describe(`Absolute ${axis} coordinate.`);

export const buildSchematicInputSchema = z.strictObject({
  name: schematicNameSchema.describe("The build's library name, from list_schematics."),
  origin: z
    .strictObject({ x: coordinate("X"), y: coordinate("Y"), z: coordinate("Z") })
    .describe("Where the placed build's lowest north-west corner goes; layer 0 sits at this y."),
  rotation: z
    .union(ROTATIONS.map((degrees) => z.literal(degrees)))
    .default(0)
    .describe("Degrees to turn the build clockwise seen from above."),
  mirror: z.boolean().default(false).describe("Flip the build east to west before turning it."),
  replace: z
    .array(z.strictObject({ from: registryNameSchema, to: registryNameSchema }))
    .max(64)
    .default([])
    .describe("Blocks to swap, such as {from: stone_bricks, to: cobblestone} to build with what the bot has."),
  skip: z.array(registryNameSchema).max(64).default([]).describe("Blocks to leave out of the build."),
  from_y: z.number().int().min(0).default(0).describe("Lowest layer of the design to build."),
  to_y: z.number().int().min(0).optional().describe("Highest layer of the design to build; defaults to the top."),
  remove_wrong_blocks: z
    .boolean()
    .default(false)
    .describe("Dig a cell holding the wrong block before placing. Off, such cells are reported as wrong."),
  on_tool_loss: z
    .enum(["stop", "continue"])
    .default("stop")
    .describe("Stop with a partial build when the best required digging tool tier drops, or continue."),
});

export type BuildSchematicRequest = z.output<typeof buildSchematicInputSchema>;

const position = z.strictObject({ x: z.number().int(), y: z.number().int(), z: z.number().int() });

const evidence = {
  schematic: z.string(),
  /** Where the build went, or null when it was refused before anything was placed. */
  placement: z
    .strictObject({
      rotation: z.number().int(),
      mirror: z.boolean(),
      min: position,
      max: position,
    })
    .nullable(),
  /** Cells the build asked the builder for, after skips and swaps. */
  cells: z.number().int().nonnegative(),
  skipped: z.array(
    z.strictObject({ block: z.string(), reason: z.enum(SKIP_REASONS), count: z.number().int().positive() }),
  ),
  batches: z.strictObject({ built: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
  /** The audit of every batch attempted, combined; null when none was. */
  structure: structureAuditSchema.nullable(),
};

export const buildSchematicResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...evidence, status: z.literal("succeeded") }),
  z.strictObject({ ...evidence, status: z.literal("partial"), error: z.string() }),
  z.strictObject({ ...evidence, status: z.literal("failed"), error: z.string() }),
]);

export type BuildSchematicResult = z.output<typeof buildSchematicResultSchema>;

export const buildSchematicOutcomes = {
  unavailable: (reason: string) => `[SCHEMATIC_UNAVAILABLE] ${reason}`,
  nothingToBuild: () =>
    "[SCHEMATIC_NOTHING_TO_BUILD] No placeable cells remain after the layers, skips and swaps asked for.",
  tooLarge: (cells: number) =>
    `[SCHEMATIC_TOO_LARGE] ${cells} cells is more than ${MAX_SCHEMATIC_BUILD_CELLS}; build a range of layers with ` +
    "from_y and to_y.",
  stoppedAt: (batch: number, total: number, reason: string) =>
    `[SCHEMATIC_STOPPED] Batch ${batch} of ${total} did not finish; later batches were not attempted. ${reason}`,
} as const;
