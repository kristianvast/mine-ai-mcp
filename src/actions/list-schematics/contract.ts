import { z } from "zod";
import { schematicNameSchema, SKIP_REASONS } from "../../schematics/index.js";

export const LIST_SCHEMATICS = "list_schematics" as const;
export const LIST_SCHEMATICS_DESCRIPTION =
  "Browse the library of community builds (houses, farms, redstone) to study or build. Without name, lists every " +
  "build with its size, tags, source, game version and how many of its blocks the bots can place; query keeps builds " +
  "whose title, description or tags contain the words. With name, shows that build's materials against what the bot " +
  "carries, the blocks the bots cannot place, block states they will place without (a redstone build may then not " +
  "work), and its layers as top-down grids, north up and east right, from from_y to to_y. Read the layers for ideas " +
  "and build your own version with build_structure, or place it whole or adapted with build_schematic.";

export const listSchematicsInputSchema = z.strictObject({
  name: schematicNameSchema.optional().describe("One build to show in detail, by its library name."),
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Words every listed build's title, description or tags must contain, such as 'iron farm'."),
  from_y: z.number().int().min(0).default(0).describe("Lowest layer to draw, counted from the build's bottom layer 0."),
  to_y: z.number().int().min(0).optional().describe("Highest layer to draw; defaults to the top."),
});

export type ListSchematicsRequest = z.output<typeof listSchematicsInputSchema>;

const size = z.strictObject({ x: z.number().int(), y: z.number().int(), z: z.number().int() });

export const schematicSummarySchema = z.strictObject({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  author: z.string(),
  source: z.string(),
  minecraft_version: z.string(),
  notes: z.string().optional(),
  size,
  /** Non-air blocks in the design. */
  blocks: z.number().int().nonnegative(),
  /** Of those, how many the bots can place on this server. */
  placeable: z.number().int().nonnegative(),
});

export const schematicDetailSchema = schematicSummarySchema.extend({
  materials: z.array(
    z.strictObject({ block: z.string(), count: z.number().int().positive(), carried: z.number().int().nonnegative() }),
  ),
  skipped: z.array(
    z.strictObject({ block: z.string(), reason: z.enum(SKIP_REASONS), count: z.number().int().positive() }),
  ),
  dropped: z.array(z.strictObject({ block: z.string(), properties: z.array(z.string()) })),
  layers: z.strictObject({
    from_y: z.number().int(),
    to_y: z.number().int(),
    legend: z.array(z.strictObject({ symbol: z.string(), block: z.string(), count: z.number().int().positive() })),
    layers: z.array(z.strictObject({ y: z.number().int(), rows: z.array(z.string()) })),
    next_from_y: z.number().int().nullable(),
  }),
});

export const listSchematicsResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("succeeded"),
    catalogue: z.array(schematicSummarySchema).optional(),
    /** Library folders left out of the catalogue, and why. */
    problems: z.array(z.strictObject({ name: z.string(), error: z.string() })).optional(),
    schematic: schematicDetailSchema.optional(),
  }),
  z.strictObject({ status: z.literal("failed"), error: z.string() }),
]);

export type SchematicSummary = z.output<typeof schematicSummarySchema>;
export type SchematicDetail = z.output<typeof schematicDetailSchema>;
export type ListSchematicsResult = z.output<typeof listSchematicsResultSchema>;
