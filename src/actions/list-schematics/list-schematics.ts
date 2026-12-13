/**
 * `list_schematics`: the library of community builds as a bot sees it. The
 * catalogue helps a bot choose; the detail of one build is what it studies,
 * drawn as layers it can read for ideas and adapt in its own build_structure
 * cells, with the materials and the parts the bots cannot reproduce up front.
 */
import type { Bot } from "mineflayer";
import {
  DEFAULT_SCHEMATIC_LIBRARY,
  drawLayers,
  listLibrary,
  loadSchematic,
  materials,
  planCells,
  SKIP_REASON_WORDS,
  type LibraryEntry,
  type Schematic,
} from "../../schematics/index.js";
import { defineAction } from "../action.js";
import { markdownCodeBlock } from "../markdown.js";
import {
  LIST_SCHEMATICS,
  LIST_SCHEMATICS_DESCRIPTION,
  listSchematicsInputSchema,
  listSchematicsResultSchema,
  type ListSchematicsRequest,
  type ListSchematicsResult,
  type SchematicDetail,
  type SchematicSummary,
} from "./contract.js";

/** Enough grid for a 30 by 30 floor plan over six layers, without burying the rest of the answer. */
export const LAYER_CHAR_BUDGET = 6000;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function summarize(bot: Bot, entry: LibraryEntry, schematic: Schematic): SchematicSummary {
  return {
    name: entry.name,
    ...entry.manifest,
    size: schematic.size,
    blocks: schematic.blocks.length,
    placeable: planCells(schematic.blocks, bot.registry).cells.length,
  };
}

function matches(entry: LibraryEntry, query: string | undefined): boolean {
  if (query === undefined) return true;
  const text = [entry.name, entry.manifest.title, entry.manifest.description, ...entry.manifest.tags]
    .join(" ")
    .toLowerCase();
  return query.toLowerCase().split(/\s+/u).every((word) => text.includes(word));
}

export async function listSchematics(
  bot: Bot,
  directory: string,
  request: ListSchematicsRequest,
): Promise<ListSchematicsResult> {
  if (request.name !== undefined) {
    let loaded: Awaited<ReturnType<typeof loadSchematic>>;
    try {
      loaded = await loadSchematic(directory, request.name);
    } catch (error) {
      return { status: "failed", error: `[SCHEMATIC_UNAVAILABLE] ${message(error)}` };
    }
    const { entry, schematic } = loaded;
    const plan = planCells(schematic.blocks, bot.registry);
    const carried = new Map<string, number>();
    for (const item of bot.inventory.items()) carried.set(item.name, (carried.get(item.name) ?? 0) + item.count);
    const detail: SchematicDetail = {
      ...summarize(bot, entry, schematic),
      materials: materials(plan.cells).map((entry) => ({ ...entry, carried: carried.get(entry.block) ?? 0 })),
      skipped: plan.skipped,
      dropped: plan.dropped,
      layers: drawLayers(schematic, request.from_y, request.to_y ?? schematic.size.y - 1, LAYER_CHAR_BUDGET),
    };
    return { status: "succeeded", schematic: detail };
  }
  const { entries, problems } = listLibrary(directory);
  const catalogue: SchematicSummary[] = [];
  for (const entry of entries.filter((candidate) => matches(candidate, request.query))) {
    try {
      catalogue.push(summarize(bot, entry, (await loadSchematic(directory, entry.name)).schematic));
    } catch (error) {
      problems.push({ name: entry.name, error: message(error) });
    }
  }
  return { status: "succeeded", catalogue, ...(problems.length > 0 && { problems }) };
}

const sizeText = ({ x, y, z }: SchematicSummary["size"]) => `${x}x${y}x${z} (x by y by z)`;

function formatDetail(detail: SchematicDetail): string {
  const lines = [
    `## ${detail.title} (\`${detail.name}\`)`,
    detail.description,
    `- Size ${sizeText(detail.size)}, ${detail.blocks} blocks, ${detail.placeable} the bots can place`,
    `- By ${detail.author} for Minecraft ${detail.minecraft_version}: ${detail.source}`,
    ...(detail.notes ? [`- Notes: ${detail.notes}`] : []),
    `- Tags: ${detail.tags.join(", ") || "none"}`,
    "",
    "### Materials (needed / carried)",
    ...detail.materials.map((entry) => `- ${entry.block}: ${entry.count} / ${entry.carried}`),
  ];
  if (detail.skipped.length > 0) {
    lines.push("", "### Left out", ...detail.skipped.map((entry) => `- ${entry.count} ${entry.block}: ${SKIP_REASON_WORDS[entry.reason]}`));
  }
  if (detail.dropped.length > 0) {
    lines.push(
      "",
      "### Placed without these block states (the build may not work as designed)",
      ...detail.dropped.map((entry) => `- ${entry.block}: ${entry.properties.join(", ")}`),
    );
  }
  const view = detail.layers;
  lines.push(
    "",
    `### Layers ${view.from_y} to ${view.to_y} of 0 to ${detail.size.y - 1}, north up, east right, . is air`,
    ...view.legend.map((entry) => `- \`${entry.symbol}\` ${entry.block} (${entry.count})`),
    "",
    markdownCodeBlock(view.layers.map((layer) => [`y ${layer.y}`, ...layer.rows].join("\n")).join("\n\n")),
  );
  if (view.next_from_y !== null) lines.push("", `More layers: ask again with from_y ${view.next_from_y}.`);
  return lines.join("\n");
}

export function formatListSchematicsResult(result: ListSchematicsResult): string {
  if (result.status === "failed") return `**Not found:** ${result.error}`;
  if (result.schematic) return formatDetail(result.schematic);
  const catalogue = result.catalogue ?? [];
  const lines =
    catalogue.length === 0
      ? ["No builds in the library match."]
      : [
          `${catalogue.length} build${catalogue.length === 1 ? "" : "s"} in the library; pass a name to study one.`,
          "",
          ...catalogue.map(
            (entry) =>
              `- \`${entry.name}\`: ${entry.title}, ${sizeText(entry.size)}, ${entry.placeable} of ${entry.blocks} ` +
              `blocks placeable, Minecraft ${entry.minecraft_version}, tags ${entry.tags.join(", ") || "none"}. ${entry.description}`,
          ),
        ];
  for (const problem of result.problems ?? []) lines.push(`- Left out \`${problem.name}\`: ${problem.error}`);
  return lines.join("\n");
}

export function createListSchematicsAction(bot: Bot, directory: string = DEFAULT_SCHEMATIC_LIBRARY) {
  return defineAction({
    name: LIST_SCHEMATICS,
    description: LIST_SCHEMATICS_DESCRIPTION,
    inputSchema: listSchematicsInputSchema,
    resultSchema: listSchematicsResultSchema,
    formatResult: formatListSchematicsResult,
    execution: { kind: "information" },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parse: (input: unknown) => listSchematicsInputSchema.parse(input ?? {}),
    execute: async (request, context) => {
      context.signal?.throwIfAborted();
      return listSchematics(bot, directory, request);
    },
  });
}
