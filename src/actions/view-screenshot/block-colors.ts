import { readFileSync } from "node:fs";

export type Color = readonly [number, number, number, number];
export type Colors = readonly [...Color, ...Color];
const colors: Readonly<Record<string, Colors>> = JSON.parse(readFileSync(new URL("./block-colors.json", import.meta.url), "utf8"));

export function colorFor(name: string, fallbacks: Map<string, Colors>): Colors {
  if (Object.hasOwn(colors, name)) return colors[name];
  const cached = fallbacks.get(name);
  if (cached) return cached;
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619);
  const r = 76 + (hash & 127), g = 76 + (hash >>> 8 & 127), b = 76 + (hash >>> 16 & 127);
  const color: Colors = [r, g, b, 255, r, g, b, 255];
  fallbacks.set(name, color);
  return color;
}
