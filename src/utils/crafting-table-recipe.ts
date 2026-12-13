import type { Bot } from "mineflayer";

type Recipe = ReturnType<Bot["recipesAll"]>[number];

/** The vanilla plank tag permits mixed woods in the 2×2 table recipe. */
export function mixedCraftingTableRecipe(
  recipes: readonly Recipe[],
  available: ReadonlyMap<number, number>,
  tables: number,
): Recipe | undefined {
  const template = recipes[0];
  if (!template || template.requiresTable || template.result.count !== 1) return;
  const plankIds = new Set(recipes.flatMap((recipe) =>
    recipe.delta.filter((item) => item.count === -4).map((item) => item.id),
  ));
  const slots: Recipe["inShape"][number] = [];
  const inputs: Recipe["delta"] = [];
  for (const id of plankIds) {
    const count = Math.min(4 - slots.length, Math.floor((available.get(id) ?? 0) / tables));
    if (count === 0) continue;
    for (let i = 0; i < count; i++) slots.push({ id, metadata: null, count: 1 });
    inputs.push({ id, metadata: null, count: -count });
    if (slots.length === 4) break;
  }
  if (slots.length !== 4 || inputs.length < 2) return;
  return {
    ...template,
    inShape: [slots.slice(0, 2), slots.slice(2)],
    delta: [...inputs, template.result],
  };
}
