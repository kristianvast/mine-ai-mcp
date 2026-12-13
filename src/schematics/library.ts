/**
 * The builds bots may choose from: `schematics/<name>/` in this repository,
 * each holding a `schematic.json` that says what the build is and where it came
 * from, and one schematic file. Size and materials are read from the file, so
 * a manifest cannot disagree with the design it describes.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { readSchematic, SCHEMATIC_EXTENSIONS, type Schematic } from "./format.js";

export const DEFAULT_SCHEMATIC_LIBRARY = fileURLToPath(new URL("../../schematics/", import.meta.url));

export const MANIFEST_FILE = "schematic.json";

/** A library folder name, which is also how a bot asks for the build. */
export const schematicNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/u, "A schematic name is lowercase letters, digits, - and _.");

export const schematicManifestSchema = z.strictObject({
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  tags: z.array(z.string().trim().min(1)).default([]),
  author: z.string().trim().min(1),
  source: z.url(),
  minecraft_version: z.string().trim().min(1),
  notes: z.string().trim().min(1).optional(),
});

export type SchematicManifest = z.output<typeof schematicManifestSchema>;

export interface LibraryEntry {
  readonly name: string;
  readonly manifest: SchematicManifest;
  readonly file: string;
}

export interface LibraryProblem {
  readonly name: string;
  readonly error: string;
}

function readEntry(directory: string, name: string): LibraryEntry {
  const folder = join(directory, name);
  const manifest = schematicManifestSchema.parse(JSON.parse(readFileSync(join(folder, MANIFEST_FILE), "utf8")));
  const files = readdirSync(folder).filter((file) =>
    (SCHEMATIC_EXTENSIONS as readonly string[]).includes(extname(file).toLowerCase()),
  );
  if (files.length !== 1) {
    throw new Error(`Expected one ${SCHEMATIC_EXTENSIONS.join(", ")} file, found ${files.length}.`);
  }
  return { name, manifest, file: join(folder, files[0]!) };
}

/** Every well-formed build in the library by name, and why each other folder was left out. */
export function listLibrary(directory: string): { entries: LibraryEntry[]; problems: LibraryProblem[] } {
  const entries: LibraryEntry[] = [];
  const problems: LibraryProblem[] = [];
  const folders = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of folders) {
    if (!schematicNameSchema.safeParse(name).success) {
      problems.push({ name, error: "The folder name is not a valid schematic name." });
      continue;
    }
    try {
      entries.push(readEntry(directory, name));
    } catch (error) {
      problems.push({ name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { entries, problems };
}

const parsed = new Map<string, { readonly modified: number; readonly schematic: Promise<Schematic> }>();

/** One build's manifest and design; a file is parsed once until it changes on disk. */
export async function loadSchematic(
  directory: string,
  name: string,
): Promise<{ entry: LibraryEntry; schematic: Schematic }> {
  const folders = readdirSync(directory, { withFileTypes: true });
  if (!folders.some((folder) => folder.isDirectory() && folder.name === name)) {
    throw new Error(`The schematic library has no build named ${name}.`);
  }
  const entry = readEntry(directory, name);
  const modified = statSync(entry.file).mtimeMs;
  let cached = parsed.get(entry.file);
  if (cached?.modified !== modified) {
    cached = { modified, schematic: readSchematic(readFileSync(entry.file), entry.file) };
    parsed.set(entry.file, cached);
    cached.schematic.catch(() => parsed.delete(entry.file));
  }
  return { entry, schematic: await cached.schematic };
}
