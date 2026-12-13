import type { Bot } from "mineflayer";
import { enchantmentsOf } from "../world/enchantments.js";

/** Mineflayer's native dig calls this method before it sends a start-dig packet. */
export function attachPaperDigging(bot: Bot): void {
  const nativeDigTime = bot.digTime.bind(bot);
  bot.digTime = (block) => {
    const tool = bot.heldItem;
    const helmet = bot.inventory.slots[bot.getEquipmentDestSlot("head")];
    if ((!tool || Array.isArray(tool.enchants)) && (!helmet || Array.isArray(helmet.enchants))) {
      return nativeDigTime(block);
    }

    // The pinned fork concatenates the raw enchanted-item component as if it
    // were the legacy NBT list. Preserve its other native dig-time inputs.
    const { onGround, effects } = bot.entity;
    const eyeBlock = (bot as Bot & { _getBlockAtEyeLevel(): typeof block | null })._getBlockAtEyeLevel();
    return block.digTime(
      tool?.type ?? null,
      bot.game.gameMode === "creative",
      eyeBlock?.name === "water" || eyeBlock?.name === "flowing_water",
      !onGround,
      [...enchantmentsOf(bot, tool), ...enchantmentsOf(bot, helmet)],
      effects,
    );
  };
}
