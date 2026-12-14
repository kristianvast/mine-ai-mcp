import { z } from "zod";
import { actionResultSchema } from "../action.js";

export const VIEW_FIRST_PERSON = "view_first_person";
export const VIEW_FIRST_PERSON_DESCRIPTION =
  "See a first-person PNG through the bot's eyes, without moving or turning. Shows loaded terrain and nearby entities up to 64 blocks away. Optionally point the camera at coordinates or override its yaw and pitch.";

const point = z.strictObject({ x: z.number(), y: z.number(), z: z.number() });
export const viewFirstPersonInputSchema = z.strictObject({
  yaw: z.number().min(-360).max(360).optional().describe("Yaw in degrees: 0 south, 90 west, 180 north, -90 east. Omit to keep the current yaw."),
  pitch: z.number().min(-90).max(90).optional().describe("Pitch in degrees: positive down, negative up. Omit to keep the current pitch."),
  look_at: point.optional().describe("World coordinates to aim at instead of yaw or pitch."),
  max_size: z.number().int().min(256).max(1024).default(640).describe("Image width in pixels; height follows a 16:9 aspect ratio."),
}).refine(({ look_at, yaw, pitch }) => !look_at || (yaw === undefined && pitch === undefined), {
  message: "Use look_at or yaw/pitch, not both.",
  path: ["look_at"],
});

export const viewFirstPersonResultSchema = actionResultSchema({
  screenshot: z.strictObject({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    png: z.string().nullable(),
    savedAs: z.string().nullable(),
  }),
});

export type ViewFirstPersonRequest = z.output<typeof viewFirstPersonInputSchema>;
