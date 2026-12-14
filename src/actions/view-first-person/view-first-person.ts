import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import { defineAction } from "../action.js";
import {
  VIEW_FIRST_PERSON, VIEW_FIRST_PERSON_DESCRIPTION, viewFirstPersonInputSchema, viewFirstPersonResultSchema,
  type ViewFirstPersonRequest,
} from "./contract.js";
import type { EntityBox, Vector } from "./entities.js";
import { renderFirstPerson, VIEW_DISTANCE } from "./render.js";

const DEG = Math.PI / 180;
const PLAYER = [67, 211, 218] as const;
const ITEM = [246, 202, 71] as const;
const MOB = [206, 84, 121] as const;

function aim(entity: Bot["entity"], [x, y, z]: Vector, request: ViewFirstPersonRequest) {
  if (request.look_at) {
    const dx = request.look_at.x - x, dy = request.look_at.y - y, dz = request.look_at.z - z;
    const horizontal = Math.hypot(dx, dz);
    return {
      yaw: horizontal === 0 ? entity.yaw : Math.atan2(-dx, -dz),
      pitch: horizontal === 0 && dy === 0 ? entity.pitch : Math.atan2(dy, horizontal),
    };
  }
  return {
    // Minecraft degrees face south at zero; Mineflayer radians face north at zero.
    yaw: request.yaw === undefined ? entity.yaw : Math.PI - request.yaw * DEG,
    pitch: request.pitch === undefined ? entity.pitch : -request.pitch * DEG,
  };
}

function entityBoxes(bot: Bot, [ox, oy, oz]: Vector): EntityBox[] {
  const boxes: EntityBox[] = [];
  for (const entity of Object.values(bot.entities)) {
    if (entity.id === bot.entity.id || entity.isValid === false) continue;
    const item = entity.name === "item";
    const half = (entity.width || (item ? 0.25 : 0)) / 2;
    const height = entity.height || (item ? 0.25 : 0);
    if (!(half > 0 && height > 0)) continue;
    const { x, y, z } = entity.position;
    const min: Vector = [x - ox - half, y - oy, z - oz - half];
    const max: Vector = [x - ox + half, y - oy + height, z - oz + half];
    if (min.some((value, axis) => value > VIEW_DISTANCE || max[axis] < -VIEW_DISTANCE)) continue;
    boxes.push({ min, max, color: entity.type === "player" ? PLAYER : item ? ITEM : MOB });
  }
  return boxes;
}

export function createViewFirstPersonAction(bot: Bot, saveDir?: string) {
  return defineAction({
    name: VIEW_FIRST_PERSON,
    description: VIEW_FIRST_PERSON_DESCRIPTION,
    inputSchema: viewFirstPersonInputSchema,
    resultSchema: viewFirstPersonResultSchema,
    execution: { kind: "information" },
    annotations: { title: VIEW_FIRST_PERSON, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parse: (input) => viewFirstPersonInputSchema.parse(input ?? {}),
    formatResult: ({ screenshot }) => `First-person view (${screenshot.width}×${screenshot.height}), attached as a PNG.`,
    images: (result) => {
      const { png } = result.screenshot;
      return {
        images: png ? [{ data: png, mimeType: "image/png" }] : [],
        result: { ...result, screenshot: { ...result.screenshot, png: null } },
      };
    },
    execute: async (request) => {
      const { position } = bot.entity;
      const observedEyeHeight: unknown = Reflect.get(bot.entity, "eyeHeight");
      const eye: Vector = [position.x, position.y + (typeof observedEyeHeight === "number" ? observedEyeHeight : 1.62), position.z];
      const { width, height, png } = renderFirstPerson({
        eye,
        timeOfDay: bot.time.timeOfDay,
        entities: entityBoxes(bot, eye),
        block: (x, y, z) => bot.blockAt(new Vec3(x, y, z), false)?.name ?? null,
      }, { ...aim(bot.entity, eye, request), width: request.max_size });
      const savedAs = saveDir ? join(saveDir, "first-person.png") : null;
      if (saveDir && savedAs) {
        mkdirSync(saveDir, { recursive: true });
        writeFileSync(savedAs, png);
      }
      return { status: "succeeded", screenshot: { width, height, png: Buffer.from(png).toString("base64"), savedAs } };
    },
  });
}
