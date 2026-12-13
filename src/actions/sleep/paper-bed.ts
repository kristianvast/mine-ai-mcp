import type { Bot } from "mineflayer";
import nbt from "prismarine-nbt";
import { Vec3 } from "vec3";
import { armSignal } from "../../utils/signals.js";
import type { WorldBlock } from "../../world/block-classification.js";

const ENTRY_TIMEOUT_MS = 3_000;
const UP = new Vec3(0, 1, 0);
const REFUSALS = {
  "block.minecraft.bed.no_sleep": "You can sleep only at night or during thunderstorms",
  "block.minecraft.bed.not_safe": "There are monsters nearby",
  "block.minecraft.bed.obstructed": "The bed is obstructed",
  "block.minecraft.bed.occupied": "The bed is occupied",
  "block.minecraft.bed.too_far_away": "The bed is too far away",
} as const;

/** Click the actual bed surface, then await the server's acceptance or refusal. */
export async function enterPaperBed(bot: Bot, bed: WorldBlock, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const top = Math.max(...bed.shapes.map((shape) => shape[4]));
  if (!Number.isFinite(top)) throw new Error("The selected bed has no usable surface.");

  let refusal: string | null = null;
  const recordRefusal = (key: unknown) => {
    if (typeof key === "string" && Object.hasOwn(REFUSALS, key)) {
      refusal = REFUSALS[key as keyof typeof REFUSALS];
    }
  };
  const onOverlay = (component: { translate?: string }) => recordRefusal(component.translate);
  const onDedicatedOverlay = (packet: { readonly text: Parameters<typeof nbt.simplify>[0] }) => {
    const component: unknown = nbt.simplify(packet.text);
    if (typeof component === "object" && component !== null && "translate" in component) {
      recordRefusal(component.translate);
    }
  };
  // Mineflayer relays system-chat overlays to actionBar, but does not
  // relay the dedicated action_bar packet.
  bot.on("actionBar", onOverlay);
  bot._client.on("action_bar", onDedicatedOverlay);
  const receipt = armSignal([bot, bot._client], ["sleep", "actionBar", "action_bar"], () =>
    bot.isSleeping ? { kind: "entered" } as const : refusal ? { kind: "refused", refusal } as const : null,
  { context: { signal } });
  try {
    const activation = bot.activateBlock(bed, UP, new Vec3(0.5, top, 0.5));
    // Mineflayer can wait for a look/physics tick before it sends the click.
    // Arm before activation, but don't spend the server's receipt budget aiming.
    const outcome = await Promise.race([receipt.promise, activation.then(() => receipt.settle(ENTRY_TIMEOUT_MS))]);
    signal?.throwIfAborted();
    if (outcome.kind !== "signalled") throw new Error("No sleep confirmation or bed refusal arrived from the server.");
    if (outcome.value.kind === "refused") throw new Error(outcome.value.refusal);
  } finally {
    receipt.cancel();
    bot.off("actionBar", onOverlay);
    bot._client.off("action_bar", onDedicatedOverlay);
  }
}
