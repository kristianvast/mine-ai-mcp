/**
 * `view_screenshot`: a build as pictures. Text grids tell a bot which block is
 * where, but not whether the thing looks right; a rendered image does, for a
 * model that can see. The box is read once from loaded chunks and every view
 * is drawn from that read.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import { defineAction } from "../action.js";
import {
  parseViewScreenshotRequest,
  VIEW_SCREENSHOT,
  VIEW_SCREENSHOT_DESCRIPTION,
  viewScreenshotInputSchema,
  viewScreenshotResultSchema,
  type ViewScreenshotRequest,
  type ViewScreenshotResult,
} from "./contract.js";
import { renderView, VIEW_DESCRIPTIONS, type VoxelCell, type VoxelScene } from "./render.js";

const KEEP_SAVED = 60;
const UNLOADED: VoxelCell = { name: "unloaded", box: null };
// Liquids have no collision shape, but they read as a body of liquid, not as small posts.
const LIQUID_BOX = [0, 0, 0, 1, 0.875, 1] as const;
const LIQUIDS = new Set(["water", "lava"]);

type Box = readonly [number, number, number, number, number, number];

function unionBox(shapes: readonly (readonly number[])[]): Box | null {
  if (shapes.length === 0) return null;
  const box = [1, 1, 1, 0, 0, 0];
  for (const shape of shapes) {
    for (let axis = 0; axis < 3; axis += 1) {
      box[axis] = Math.max(0, Math.min(box[axis]!, shape[axis]!));
      box[axis + 3] = Math.min(1, Math.max(box[axis + 3]!, shape[axis + 3]!));
    }
  }
  return box as unknown as Box;
}

function readScene(bot: Bot, request: ViewScreenshotRequest): { scene: VoxelScene; unloaded: number; min: Vec3; max: Vec3 } {
  const min = new Vec3(
    Math.min(request.from.x, request.to.x),
    Math.min(request.from.y, request.to.y),
    Math.min(request.from.z, request.to.z),
  );
  const max = new Vec3(
    Math.max(request.from.x, request.to.x),
    Math.max(request.from.y, request.to.y),
    Math.max(request.from.z, request.to.z),
  );
  const size = { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 };
  const cells: VoxelCell[] = [];
  let unloaded = 0;
  for (let y = 0; y < size.y; y += 1)
    for (let z = 0; z < size.z; z += 1)
      for (let x = 0; x < size.x; x += 1) {
        const block = bot.blockAt(min.offset(x, y, z));
        if (!block) unloaded += 1;
        if (!block) cells.push(UNLOADED);
        else cells.push({ name: block.name, box: LIQUIDS.has(block.name) ? LIQUID_BOX : unionBox(block.shapes ?? []) });
      }
  return {
    scene: { size, cell: (x, y, z) => cells[(y * size.z + z) * size.x + x] ?? UNLOADED },
    unloaded,
    min,
    max,
  };
}

function save(dir: string, view: string, png: Uint8Array): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replaceAll(":", "-")}-${view}.png`);
  writeFileSync(file, png);
  const saved = readdirSync(dir).filter((name) => name.endsWith(".png")).sort();
  for (const old of saved.slice(0, Math.max(0, saved.length - KEEP_SAVED))) rmSync(path.join(dir, old), { force: true });
  return file;
}

export function viewScreenshot(bot: Bot, request: ViewScreenshotRequest, saveDir?: string): ViewScreenshotResult {
  const { scene, unloaded, min, max } = readScene(bot, request);
  const views = request.views.map((view) => {
    const image = renderView(scene, view, { maxSize: request.max_size });
    return {
      view,
      description: VIEW_DESCRIPTIONS[view],
      width: image.width,
      height: image.height,
      png: Buffer.from(image.png).toString("base64"),
      savedAs: saveDir ? save(saveDir, view, image.png) : null,
    };
  });
  const screenshot = {
    dimension: bot.game.dimension,
    from: { x: min.x, y: min.y, z: min.z },
    to: { x: max.x, y: max.y, z: max.z },
    unloadedCells: unloaded,
    views,
  };
  const total = scene.size.x * scene.size.y * scene.size.z;
  if (unloaded === total) {
    return { status: "failed", error: "Every block in the box is unloaded; move closer and try again.", screenshot };
  }
  return { status: "succeeded", screenshot };
}

export function formatViewScreenshotResult(result: ViewScreenshotResult): string {
  const { screenshot } = result;
  const lines = [
    `Pictures of ${screenshot.from.x}, ${screenshot.from.y}, ${screenshot.from.z} to ${screenshot.to.x}, ${screenshot.to.y}, ${screenshot.to.z} in \`${screenshot.dimension}\`, attached in this order:`,
    ...screenshot.views.map((view, index) => `${index + 1}. ${view.view} (${view.width}x${view.height}): ${view.description}`),
  ];
  if (screenshot.unloadedCells > 0) lines.push(`${screenshot.unloadedCells} cells were unloaded and are left out.`);
  if (result.status !== "succeeded") lines.push("", `**Observed stop:** ${result.error}`);
  return lines.join("\n");
}

export function createViewScreenshotAction(bot: Bot, saveDir?: string) {
  return defineAction({
    name: VIEW_SCREENSHOT,
    description: VIEW_SCREENSHOT_DESCRIPTION,
    inputSchema: viewScreenshotInputSchema,
    resultSchema: viewScreenshotResultSchema,
    formatResult: formatViewScreenshotResult,
    images: (result) => ({
      images: result.screenshot.views.flatMap((view) => (view.png ? [{ data: view.png, mimeType: "image/png" as const }] : [])),
      result: {
        ...result,
        screenshot: { ...result.screenshot, views: result.screenshot.views.map((view) => ({ ...view, png: null })) },
      },
    }),
    execution: { kind: "information" },
    annotations: { title: VIEW_SCREENSHOT, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parse: parseViewScreenshotRequest,
    execute: async (request) => viewScreenshot(bot, request, saveDir),
  });
}
