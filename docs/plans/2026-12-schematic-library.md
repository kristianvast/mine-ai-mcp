# Schematic library

Bots can browse a library of community builds (Litematica, Sponge and vanilla
structure files), study them layer by layer for ideas, and build them exactly or
adapted.

## Library on disk

`schematics/<name>/` in this repository, copied into the image by the
Dockerfile's `COPY . .`. Each folder holds:

- `schematic.json`: `title`, `description`, `tags`, `author`, `source` (URL),
  `minecraft_version`, optional `notes`.
- exactly one schematic file: `.litematic`, `.schem` (Sponge v2 or v3) or
  `.nbt` (vanilla structure block). Legacy MCEdit `.schematic` files use
  numeric ids from before 1.13 and are refused.

Size, palette and materials come from the file, never from the manifest.

## Code

- `src/schematics/` (new layer above `utils`): reading the three formats into
  one shape (relative cells with block name and properties), loading the
  library, and rotating, mirroring and translating cells.
- `list_schematics` (information): without `name`, the catalogue, filterable
  by `query`; with `name`, its size, materials against what the bot carries,
  what the bots cannot build, and a top-down text grid per layer (`from_y` and
  `to_y` select layers). The grid is how a bot takes inspiration: it reads
  the design and writes its own `build_structure` cells.
- `build_schematic` (task): `name`, `origin`, `rotation`, `mirror`, `replace`
  (material swaps), `skip` (leave blocks out), `from_y`/`to_y` (build some
  layers). It converts cells to `build_structure` cells and runs the same
  build process in batches of up to 1024 cells, lowest first, stopping at the
  first batch that does not complete. Sending the same request again resumes.

## What cannot be reproduced yet

The build process places the carried item named like the block and sets only
facing, half and axis. So:

- Blocks with no same-named item (wall torches, redstone wire, crops, liquids,
  potted plants) are skipped and reported.
- The second half of doors, beds and tall plants is skipped; placing the first
  half creates it.
- Other properties (repeater delay, comparator mode, hopper output, double
  slabs) are dropped and counted, so a redstone farm may be placed but not
  work. Teaching the builder item-for-block placement and more properties is
  a follow-up.
