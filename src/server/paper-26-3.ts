import type { Bot } from "mineflayer";
import nbt from "prismarine-nbt";
import type { OperatorNotices } from "./operator-notices.js";
import { attachPaperCrafting } from "./paper-crafting.js";
import { attachPaperDigging } from "./paper-digging.js";

const POST_SPAWN_CHAT_COOLDOWN_MS = 6_000;
/** AuthMe repeats its login reminder every few seconds; answer it at most this often. */
const AUTHME_CHAT_LOGIN_INTERVAL_MS = 10_000;
const AUTHME_CHAT_LOGIN_PROMPT = /\/login\b/i;
const INVENTORY_RESYNC_INTERVAL_MS = 30_000;
const INVENTORY_RESYNC_TIMEOUT_MS = 2_000;
const STALE_INVENTORY_STATE_ID = 0x7fffffff;
const OUTSIDE_WINDOW_SLOT = -999;
const spawnTimes = new WeakMap<Bot, number>();

export async function waitForPostSpawnChatCooldown(bot: Bot, signal?: AbortSignal): Promise<void> {
  const spawnedAt = spawnTimes.get(bot);
  if (spawnedAt === undefined) return;
  const remaining = POST_SPAWN_CHAT_COOLDOWN_MS - (Date.now() - spawnedAt);
  if (remaining <= 0) return;
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Chat cooldown cancelled."));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Chat cooldown cancelled."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, remaining);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function nbtFieldValue(value: unknown): unknown {
  const record = asRecord(value);
  return record ? record.value : undefined;
}

function extractAuthMeSubmit(dialog: unknown): { readonly submitId: string; readonly inputKeys: readonly string[] } | null {
  const root = asRecord(nbtFieldValue(dialog));
  if (!root) return null;
  const actionsList = nbtFieldValue(nbtFieldValue(root.actions));
  if (!Array.isArray(actionsList)) return null;
  let submitId: string | null = null;
  for (const item of actionsList) {
    const action = asRecord(nbtFieldValue(asRecord(item)?.action));
    const id = nbtFieldValue(action?.id);
    if (typeof id === "string" && id.startsWith("authme:") && id.endsWith("/submit")) {
      submitId = id;
      break;
    }
  }
  if (!submitId) return null;
  const inputsList = nbtFieldValue(nbtFieldValue(root.inputs));
  const inputKeys: string[] = [];
  if (Array.isArray(inputsList)) {
    for (const input of inputsList) {
      const key = nbtFieldValue(asRecord(input)?.key);
      if (typeof key === "string") inputKeys.push(key);
    }
  }
  return { submitId, inputKeys };
}

export function attachPaper263Fixes(bot: Bot, notices: OperatorNotices): void {
  const client = bot._client;
  let crafting = () => false;

  client.on("show_dialog", (packet: { readonly dialog?: unknown }) => {
    const parsed = extractAuthMeSubmit(packet?.dialog);
    if (!parsed) return;
    const password = process.env.MINECRAFT_PASSWORD;
    if (!password) {
      notices.stderr("[paper-26.3] Server requested AuthMe login dialog, but MINECRAFT_PASSWORD is not set.");
      return;
    }
    if (password.length > 30) {
      notices.stderr("[paper-26.3] Warning: MINECRAFT_PASSWORD exceeds AuthMe's 30-character limit.");
    }
    const value: Record<string, { readonly type: "string"; readonly value: string }> = {};
    for (const key of parsed.inputKeys) {
      value[key] = { type: "string", value: password };
    }
    notices.stdout(`[paper-26.3] Answering AuthMe pre-join dialog (${parsed.submitId}).`);
    client.write("custom_click_action", {
      id: parsed.submitId,
      nbt: nbt.protos.big.createPacketBuffer("anonymousNbt", { type: "compound", name: "", value }),
    });
  });

  const originalEmit = client.emit.bind(client);
  client.emit = function (event: string | symbol, ...args: unknown[]): boolean {
    if (event === "error" && args[0] !== undefined) {
      const err = args[0];
      const text = err instanceof Error ? err.message : String(err);
      if (text.includes("PartialReadError")) {
        notices.stderr(`[paper-26.3] Suppressed PartialReadError: ${text.slice(0, 120)}`);
        return true;
      }
    }
    return originalEmit(event, ...args);
  };

  const resyncInventory = async (): Promise<void> => {
    if (crafting() || bot.currentWindow || !bot.registry?.version?.[">="]?.("1.21.5")) return;
    const synced = new Promise<void>((resolve) => {
      const done = () => {
        client.off("window_items", onItems);
        clearTimeout(timer);
        resolve();
      };
      const onItems = (packet: { readonly windowId?: number }) => {
        if (packet.windowId === 0) done();
      };
      const timer = setTimeout(done, INVENTORY_RESYNC_TIMEOUT_MS);
      client.on("window_items", onItems);
    });
    client.write("window_click", {
      windowId: 0,
      stateId: STALE_INVENTORY_STATE_ID,
      slot: OUTSIDE_WINDOW_SLOT,
      mouseButton: 0,
      mode: 0,
      changedSlots: [],
      cursorItem: bot.version === "26.3" ? undefined : { itemCount: 0, components: [], removeComponents: [] },
    });
    await synced;
  };

  bot.once("login", () => {
    if (bot.version === "26.3") {
      crafting = attachPaperCrafting(bot);
      attachPaperDigging(bot);
    }
    const originalEquip = bot.equip.bind(bot);
    bot.equip = async (item, destination) => {
      await resyncInventory();
      const refreshed =
        item && typeof item === "object" && "name" in item
          ? (bot.inventory.items().find((candidate) => candidate.name === item.name) ?? item)
          : item;
      return originalEquip(refreshed, destination);
    };

    const originalChat = bot.chat.bind(bot);
    bot.chat = (message: string) => {
      if (message.trimStart().startsWith("/")) {
        throw new Error("Commands starting with '/' are disabled on this server.");
      }
      return originalChat(message);
    };

    // AuthMe does not always show the pre-join dialog; after a server restart it
    // can hold the spawned bot and ask for `/login` in chat until its timeout
    // kicks. Answer only server messages, through the unwrapped chat.
    let lastChatLoginAt = Number.NEGATIVE_INFINITY;
    bot.on("messagestr", (text: string, position: string) => {
      if (position === "chat" || !AUTHME_CHAT_LOGIN_PROMPT.test(text)) return;
      if (Date.now() - lastChatLoginAt < AUTHME_CHAT_LOGIN_INTERVAL_MS) return;
      lastChatLoginAt = Date.now();
      const password = process.env.MINECRAFT_PASSWORD;
      if (!password) {
        notices.stderr("[paper-26.3] Server asked for AuthMe /login, but MINECRAFT_PASSWORD is not set.");
        return;
      }
      notices.stdout("[paper-26.3] Answering AuthMe chat login prompt.");
      originalChat(`/login ${password}`);
    });
  });

  bot.once("spawn", () => {
    spawnTimes.set(bot, Date.now());
    const timer = setInterval(() => {
      void resyncInventory();
    }, INVENTORY_RESYNC_INTERVAL_MS);
    timer.unref();
    bot.once("end", () => clearInterval(timer));
  });
}
