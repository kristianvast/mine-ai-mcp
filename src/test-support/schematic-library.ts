/**
 * A schematic library in a temporary folder: each build written as a vanilla
 * structure file with its manifest, removed when the test ends.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import nbt from "prismarine-nbt";

export interface TestBuild {
  readonly blocks: readonly { x: number; y: number; z: number; name: string; properties?: Record<string, string> }[];
  readonly manifest?: Record<string, unknown>;
}

export function structureFile(blocks: TestBuild["blocks"]): Buffer {
  const states = [...new Set(blocks.map((block) => JSON.stringify([block.name, block.properties ?? {}])))];
  const size = (axis: "x" | "y" | "z") => Math.max(0, ...blocks.map((block) => block[axis])) + 1;
  const root = nbt.comp(
    {
      size: nbt.list(nbt.int([size("x"), size("y"), size("z")])),
      palette: nbt.list(
        nbt.comp(
          states.map((key) => {
            const [name, properties] = JSON.parse(key) as [string, Record<string, string>];
            return {
              Name: nbt.string(`minecraft:${name}`),
              ...(Object.keys(properties).length > 0 && {
                Properties: nbt.comp(Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, nbt.string(v)]))),
              }),
            } as never;
          }),
        ),
      ),
      blocks: nbt.list(
        nbt.comp(
          blocks.map((block) => ({
            pos: nbt.list(nbt.int([block.x, block.y, block.z])),
            state: nbt.int(states.indexOf(JSON.stringify([block.name, block.properties ?? {}]))),
          })),
        ),
      ),
    },
    "",
  );
  return gzipSync(nbt.writeUncompressed(root as never));
}

export function schematicLibrary(t: { after(fn: () => void): void }, builds: Record<string, TestBuild>): string {
  const directory = mkdtempSync(join(tmpdir(), "schematics-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const [name, build] of Object.entries(builds)) {
    mkdirSync(join(directory, name));
    writeFileSync(
      join(directory, name, "schematic.json"),
      JSON.stringify({
        title: name,
        description: `The ${name} test build.`,
        tags: [],
        author: "Test",
        source: `https://example.com/${name}`,
        minecraft_version: "1.21.4",
        ...build.manifest,
      }),
    );
    writeFileSync(join(directory, name, `${name}.nbt`), structureFile(build.blocks));
  }
  return directory;
}
