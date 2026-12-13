#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

DATA_REPO=https://github.com/suisarbre/minecraft-data.git
DATA_REV=312f3cada17a7d9e2e1a1834fe26f17296163096
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

git init -q "$tmp/md"
git -C "$tmp/md" fetch --quiet --depth 1 "$DATA_REPO" "$DATA_REV"
git -C "$tmp/md" checkout --quiet FETCH_HEAD
MD=node_modules/minecraft-data/minecraft-data/data
for d in "$tmp"/md/data/pc/*; do
  name=$(basename "$d")
  case "$name" in
    26.*|common) rm -rf "$MD/pc/$name"; cp -R "$d" "$MD/pc/" ;;
    *) mkdir -p "$MD/pc/$name"; cp -an "$d/." "$MD/pc/$name/" ;;
  esac
done
node -e '
const fs = require("fs");
const [src, dst] = process.argv.slice(1);
const a = JSON.parse(fs.readFileSync(src, "utf8"));
const b = JSON.parse(fs.readFileSync(dst, "utf8"));
for (const v of Object.keys(a.pc)) if (/^26\./.test(v)) b.pc[v] = a.pc[v];
fs.writeFileSync(dst, JSON.stringify(b, null, 2));
' "$tmp/md/data/dataPaths.json" "$MD/dataPaths.json"
node -e '
const fs = require("fs");
const f = process.argv[1];
const p = JSON.parse(fs.readFileSync(f, "utf8"));
p.types.packet_common_custom_click_action = ["container", [{ name: "id", type: "string" }, { name: "nbt", type: ["buffer", { countType: "varint" }] }]];
fs.writeFileSync(f, JSON.stringify(p, null, 2));
' "$MD/pc/26.3/protocol.json"
(cd node_modules/minecraft-data && node bin/generate_data.js)

node -e '
const fs = require("fs");
const f = "node_modules/prismarine-physics/lib/features.json";
const j = JSON.parse(fs.readFileSync(f, "utf8"));
for (const e of j) if (e.versions.includes("26.1") && !e.versions.includes("26.3")) e.versions.push("26.3");
fs.writeFileSync(f, JSON.stringify(j, null, 2));
const c = "node_modules/prismarine-chunk/src/index.js";
const s = fs.readFileSync(c, "utf8");
if (!s.includes("26.3:")) fs.writeFileSync(c, s.replace("26.1: require(\x27./pc/1.18/chunk\x27)", "26.1: require(\x27./pc/1.18/chunk\x27),\n    26.3: require(\x27./pc/1.18/chunk\x27)"));
'
echo "minecraft 26.3 support applied ($(git -C "$tmp/md" rev-parse --short HEAD))"
