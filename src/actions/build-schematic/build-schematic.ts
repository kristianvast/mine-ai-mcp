/**
 * `build_schematic`: a library build placed in the world, whole or adapted.
 * The design is turned, swapped and trimmed into build_structure cells and
 * handed to that same builder a batch at a time, lowest first, so placing a
 * community build obeys every rule a hand-written structure does.
 */
import type { Bot } from "mineflayer";
import type { NavigationRuntime } from "../../navigation/index.js";
import { prepareBotForMovement } from "../../session/prepare-body.js";
import {
  DEFAULT_SCHEMATIC_LIBRARY,
  loadSchematic,
  placeBlocks,
  placedSize,
  planCells,
  SKIP_REASON_WORDS,
} from "../../schematics/index.js";
import { defineAction, type ActionContext } from "../action.js";
import {
  buildStructure,
  productionPhysics,
  type BuildStructurePhysics,
} from "../build-structure/build-structure.js";
import {
  MAX_STRUCTURE_CELLS,
  NAMED_CELLS_PER_REASON,
  type BuildStructureRequest,
  type StructureAudit,
  type StructureCell,
} from "../build-structure/contract.js";
import { buildCheckpointSchema } from "../checkpoint-schemas.js";
import {
  BUILD_SCHEMATIC,
  BUILD_SCHEMATIC_DESCRIPTION,
  buildSchematicInputSchema,
  buildSchematicOutcomes,
  buildSchematicResultSchema,
  MAX_SCHEMATIC_BUILD_CELLS,
  type BuildSchematicRequest,
  type BuildSchematicResult,
} from "./contract.js";

function mergeAudits(earlier: StructureAudit | null, later: StructureAudit): StructureAudit {
  if (earlier === null) return later;
  const left = new Map(earlier.left.map((group) => [group.reason, { ...group, named: [...group.named] }]));
  for (const group of later.left) {
    const merged = left.get(group.reason);
    if (!merged) left.set(group.reason, group);
    else {
      merged.count += group.count;
      merged.named = [...merged.named, ...group.named].slice(0, NAMED_CELLS_PER_REASON);
    }
  }
  const missing = new Map(earlier.missing.map((entry) => [entry.block, entry.count]));
  for (const entry of later.missing) missing.set(entry.block, (missing.get(entry.block) ?? 0) + entry.count);
  return {
    dimension: later.dimension,
    cells: earlier.cells + later.cells,
    correct: earlier.correct + later.correct,
    placed: earlier.placed + later.placed,
    dug: earlier.dug + later.dug,
    wrong: earlier.wrong + later.wrong,
    left: [...left.values()].sort((a, b) => b.count - a.count),
    missing: [...missing]
      .map(([block, count]) => ({ block, count }))
      .sort((a, b) => a.block.localeCompare(b.block)),
    passes: earlier.passes + later.passes,
    complete: earlier.complete && later.complete,
  };
}

export async function buildSchematic(
  bot: Bot,
  directory: string,
  request: BuildSchematicRequest,
  context: ActionContext,
  physicsFor: (request: BuildStructureRequest) => BuildStructurePhysics,
): Promise<BuildSchematicResult> {
  const refused = (error: string, skipped: BuildSchematicResult["skipped"] = []): BuildSchematicResult => ({
    status: "failed",
    error,
    schematic: request.name,
    placement: null,
    cells: 0,
    skipped,
    batches: { built: 0, total: 0 },
    structure: null,
  });
  let schematic: Awaited<ReturnType<typeof loadSchematic>>["schematic"];
  try {
    schematic = (await loadSchematic(directory, request.name)).schematic;
  } catch (error) {
    return refused(buildSchematicOutcomes.unavailable(error instanceof Error ? error.message : String(error)));
  }
  const top = request.to_y ?? schematic.size.y - 1;
  const skip = new Set(request.skip);
  const swaps = new Map(request.replace.map(({ from, to }) => [from, to]));
  const chosen = schematic.blocks
    .filter((block) => block.y >= request.from_y && block.y <= top && !skip.has(block.name))
    .map((block) => ({ ...block, name: swaps.get(block.name) ?? block.name }))
    .filter((block) => !skip.has(block.name));
  const placement = { origin: request.origin, rotation: request.rotation, mirror: request.mirror };
  const plan = planCells(placeBlocks({ ...schematic, blocks: chosen }, placement), bot.registry);
  if (plan.cells.length === 0) return refused(buildSchematicOutcomes.nothingToBuild(), plan.skipped);
  if (plan.cells.length > MAX_SCHEMATIC_BUILD_CELLS) {
    return refused(buildSchematicOutcomes.tooLarge(plan.cells.length), plan.skipped);
  }

  const cells: StructureCell[] = [...plan.cells].sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
  const batches: StructureCell[][] = [];
  for (let start = 0; start < cells.length; start += MAX_STRUCTURE_CELLS) {
    batches.push(cells.slice(start, start + MAX_STRUCTURE_CELLS));
  }
  const size = placedSize(schematic.size, request.rotation);
  const evidence = {
    schematic: request.name,
    placement: {
      rotation: request.rotation,
      mirror: request.mirror,
      min: request.origin,
      max: {
        x: request.origin.x + size.x - 1,
        y: request.origin.y + size.y - 1,
        z: request.origin.z + size.z - 1,
      },
    },
    cells: cells.length,
    skipped: plan.skipped,
  };
  // Built once for the whole design, so no batch spends another batch's blocks as scaffold.
  const physics = physicsFor({ cells, removeWrongBlocks: request.remove_wrong_blocks, onToolLoss: request.on_tool_loss });
  let structure: StructureAudit | null = null;
  for (const [index, batch] of batches.entries()) {
    const result = await buildStructure(
      bot,
      { cells: batch, removeWrongBlocks: request.remove_wrong_blocks, onToolLoss: request.on_tool_loss },
      context,
      physics,
    );
    if (result.structure) structure = mergeAudits(structure, result.structure);
    if (result.status !== "succeeded") {
      return {
        ...evidence,
        status: result.status,
        error: buildSchematicOutcomes.stoppedAt(index + 1, batches.length, result.error),
        batches: { built: index, total: batches.length },
        structure,
      };
    }
  }
  return { ...evidence, status: "succeeded", batches: { built: batches.length, total: batches.length }, structure };
}

export function formatBuildSchematicResult(result: BuildSchematicResult): string {
  const lines: string[] = [];
  if (result.placement === null) lines.push(`**Not built:** ${"error" in result ? result.error : ""}`);
  else {
    const { min, max } = result.placement;
    const structure = result.structure;
    lines.push(
      structure?.complete && result.status === "succeeded"
        ? `\`${result.schematic}\` is built: every one of its ${result.cells} cells holds its block.`
        : `\`${result.schematic}\` is not finished: ${result.batches.built} of ${result.batches.total} batches built.`,
      `- From ${min.x}, ${min.y}, ${min.z} to ${max.x}, ${max.y}, ${max.z}, turned ${result.placement.rotation} degrees` +
        (result.placement.mirror ? ", mirrored" : ""),
    );
    if (structure) {
      lines.push(
        `- Placed ${structure.placed}, dug ${structure.dug}, correct ${structure.correct} of ${structure.cells} attempted`,
        `- Missing: ${structure.missing.map((entry) => `${entry.count} ${entry.block}`).join(", ") || "nothing"}`,
      );
    }
    if (result.status !== "succeeded") lines.push("", `**Observed stop:** ${result.error}`);
  }
  if (result.skipped.length > 0) {
    lines.push(
      "",
      "Left out:",
      ...result.skipped.map((entry) => `- ${entry.count} ${entry.block}: ${SKIP_REASON_WORDS[entry.reason]}`),
    );
  }
  return lines.join("\n");
}

export function createBuildSchematicAction(
  bot: Bot,
  navigation: NavigationRuntime,
  directory: string = DEFAULT_SCHEMATIC_LIBRARY,
  physics?: BuildStructurePhysics,
) {
  return defineAction({
    checkpointSchema: buildCheckpointSchema,
    name: BUILD_SCHEMATIC,
    description: BUILD_SCHEMATIC_DESCRIPTION,
    inputSchema: buildSchematicInputSchema,
    resultSchema: buildSchematicResultSchema,
    formatResult: formatBuildSchematicResult,
    execution: { kind: "task", prepare: () => prepareBotForMovement(bot, navigation) },
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    parse: (input: unknown) => buildSchematicInputSchema.parse(input ?? {}),
    execute: (request, context) =>
      buildSchematic(bot, directory, request, context, (whole) => physics ?? productionPhysics(bot, navigation, whole)),
  });
}
