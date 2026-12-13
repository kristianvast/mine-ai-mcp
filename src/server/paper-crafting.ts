import type { Bot } from "mineflayer";

type CraftBot = Bot & { _syncWindow(window: Bot["inventory"]): Promise<void> };

/** Reconcile the pinned Mineflayer craft plugin with Paper's predictive clicks. */
export function attachPaperCrafting(bot: Bot): () => boolean {
  const client = bot._client;
  const write = client.write.bind(client);
  const craft = bot.craft.bind(bot);
  let active = false;
  client.write = (name, packet) => {
    if (!active || name !== "window_click") return write(name, packet);
    const window = bot.currentWindow ?? bot.inventory;
    if (packet.windowId !== window.id) return write(name, packet);

    // The fork awaits updateSlot:0 on every grid click, but an unchanged
    // output isn't necessarily sent. A mismatched state requests a full
    // authoritative window (including slot 0 and the carried cursor).
    if (packet.slot >= 0 && packet.slot <= (window.id === 0 ? 4 : 9)) {
      return write(name, { ...packet, stateId: -1, changedSlots: [], cursorItem: undefined });
    }

    // The 26.3 click packet encodes empty HashedSlots as absent. The fork
    // passes Item.toNotch's present, count-zero Slot instead.
    const nonEmpty = (item: { itemCount: number } | undefined) => item?.itemCount ? item : undefined;
    return write(name, {
      ...packet,
      changedSlots: packet.changedSlots.map(({ location, item }: {
        location: number;
        item: { itemCount: number };
      }) => ({ location, item: nonEmpty(item) })),
      cursorItem: nonEmpty(packet.cursorItem),
    });
  };
  bot.craft = async (recipe, count, table) => {
    active = true;
    try {
      await craft(recipe, count, table);
      // The table path already syncs before closing. In the 2×2 path the
      // final cursor-to-inventory click otherwise remains only a prediction.
      if (!table) await (bot as CraftBot)._syncWindow(bot.inventory);
    } finally {
      active = false;
    }
  };
  return () => active;
}
