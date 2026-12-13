import { z } from "zod";
import { actionResultSchema } from "../action.js";
import { SCREENSHOT_VIEWS, type ScreenshotView } from "./render.js";

export const VIEW_SCREENSHOT = "view_screenshot" as const;

export const MAX_SCREENSHOT_SPAN = 64;
export const MAX_SCREENSHOT_HEIGHT = 48;
export const MAX_SCREENSHOT_VIEWS = 4;

export const VIEW_SCREENSHOT_DESCRIPTION =
  `Look at a build as pictures: renders the blocks in a box (up to ${MAX_SCREENSHOT_SPAN} x ${MAX_SCREENSHOT_HEIGHT} x ${MAX_SCREENSHOT_SPAN}, from loaded chunks, so stand within about 60 blocks) as PNG images you can see. Views: iso_ne, iso_nw, iso_se, iso_sw (isometric from above that corner, showing the roof and two faces), top (straight down, north up), and north, south, east, west (straight-on elevation as seen from outside that side). Colours are each block's average texture colour, not full textures. Use it to judge silhouette, proportions, roof, symmetry, holes, palette and how the build meets the ground; check exact blocks with view_blocks.`;

const pointSchema = z.strictObject({ x: z.number().int(), y: z.number().int(), z: z.number().int() });

export const viewScreenshotInputSchema = z.strictObject({
  from: pointSchema.describe("One corner of the box."),
  to: pointSchema.describe("The opposite corner of the box."),
  views: z
    .array(z.enum(SCREENSHOT_VIEWS as [ScreenshotView, ...ScreenshotView[]]))
    .min(1)
    .max(MAX_SCREENSHOT_VIEWS)
    .default(["iso_se", "iso_nw"])
    .describe("Which pictures to take; two opposite isometric corners show all four faces."),
  max_size: z.number().int().min(256).max(1024).default(768).describe("Longest image side in pixels."),
});

export const screenshotViewSchema = z.strictObject({
  view: z.enum(SCREENSHOT_VIEWS as [ScreenshotView, ...ScreenshotView[]]),
  description: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Base64 PNG; removed from what is logged and returned as JSON, and sent as an image instead. */
  png: z.string().nullable(),
  savedAs: z.string().nullable(),
});

export const viewScreenshotResultSchema = actionResultSchema({
  screenshot: z.strictObject({
    dimension: z.string(),
    from: pointSchema,
    to: pointSchema,
    unloadedCells: z.number().int().nonnegative(),
    views: z.array(screenshotViewSchema),
  }),
});

export type ViewScreenshotRequest = z.output<typeof viewScreenshotInputSchema>;
export type ViewScreenshotResult = z.output<typeof viewScreenshotResultSchema>;

export function parseViewScreenshotRequest(input: unknown): ViewScreenshotRequest {
  const request = viewScreenshotInputSchema.parse(input ?? {});
  const span = (axis: "x" | "y" | "z") => Math.abs(request.to[axis] - request.from[axis]) + 1;
  if (span("x") > MAX_SCREENSHOT_SPAN || span("z") > MAX_SCREENSHOT_SPAN) {
    throw new Error(`The box may be at most ${MAX_SCREENSHOT_SPAN} blocks across in x and z.`);
  }
  if (span("y") > MAX_SCREENSHOT_HEIGHT) throw new Error(`The box may be at most ${MAX_SCREENSHOT_HEIGHT} blocks tall.`);
  return request;
}
