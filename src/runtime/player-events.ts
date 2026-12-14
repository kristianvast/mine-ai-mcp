import type { Bot, BotEvents } from "mineflayer";
import { recordEvent, type SqlBotData } from "../bot-data/index.js";
import { isTeammateBot, type IncomingChatMessage } from "./chat-feed.js";
import { deathMessage } from "../world/death-message.js";

type PlayerMessageListener = BotEvents["chat"];
type DeathListener = BotEvents["death"];
type CancelForegroundAction = (reason: string) => unknown;

export interface ObservePlayerEventsOptions {
  readonly onIncomingMessage?: (entry: Omit<IncomingChatMessage, "id">) => void;
}

/** Persist queryable player events for the lifetime of one connected runtime. */
export function observePlayerEvents(
  bot: Bot,
  data: SqlBotData,
  cancelForegroundAction: CancelForegroundAction,
  options: ObservePlayerEventsOptions = {},
): () => void {
  const observeMessage =
    (channel: "chat" | "whisper"): PlayerMessageListener =>
    (username, message) => {
      const direction = username.toLowerCase() === bot.username.toLowerCase() ? "outgoing" : "incoming";
      const observedAt = new Date().toISOString();
      const addressed = direction === "incoming" && addressesUsername(message, bot.username);
      if (direction === "incoming") {
        options.onIncomingMessage?.({ observedAt, username, channel, message, addressed, teammate: isTeammateBot(username) });
      }
      recordEvent(data, bot.username, {
        type: "player_message",
        observedAt,
        summary: `${username}: ${message}`,
        payload: {
          username,
          channel,
          direction,
          message,
          addressed,
        },
      });
    };

  const onChat = observeMessage("chat");
  const onWhisper = observeMessage("whisper");
  let lastDeathMessage: string | null = null;
  const onCombatDeath = (packet: { playerId?: number; message?: unknown }) => {
    if (packet.playerId !== undefined && packet.playerId !== bot.entity?.id) return;
    lastDeathMessage = deathMessage(bot, packet.message);
  };
  const onDeath: DeathListener = () => {
    const position = {
      x: bot.entity.position.x,
      y: bot.entity.position.y,
      z: bot.entity.position.z,
    };
    const dimension = bot.game.dimension;
    const observedAt = new Date().toISOString();
    const cause = lastDeathMessage;
    lastDeathMessage = null;
    const summary = `${bot.username} died at ${position.x}, ${position.y}, ${position.z} in ${dimension}${cause ? `: ${cause}` : ""}.`;

    cancelForegroundAction(`${bot.username} died${cause ? `: ${cause}` : ""}.`);
    recordEvent(data, bot.username, {
      type: "player_death",
      observedAt,
      summary,
      payload: { dimension, position, cause },
    });
  };

  // Respawn updates the dimension before the destination position packet.
  // Record arrival only when forcedMove observes that new position.
  let dimension = bot.game.dimension;
  let crossing: { from: string; to: string } | null = null;
  const onRespawn = () => {
    if (bot.game.dimension === dimension) return;
    crossing = { from: dimension, to: bot.game.dimension };
    dimension = bot.game.dimension;
  };
  const onForcedMove = () => {
    if (crossing === null) return;
    const { from, to } = crossing;
    crossing = null;
    const position = {
      x: bot.entity.position.x,
      y: bot.entity.position.y,
      z: bot.entity.position.z,
    };
    recordEvent(data, bot.username, {
      type: "player_dimension_change",
      observedAt: new Date().toISOString(),
      summary: `${bot.username} arrived in ${to} from ${from}.`,
      payload: { from, to, position },
    });
  };

  bot.on("chat", onChat);
  bot.on("whisper", onWhisper);
  bot.on("death", onDeath);
  bot.on("respawn", onRespawn);
  bot.on("forcedMove", onForcedMove);
  bot._client?.on("death_combat_event", onCombatDeath);

  return () => {
    bot._client?.removeListener("death_combat_event", onCombatDeath);
    bot.off("respawn", onRespawn);
    bot.off("forcedMove", onForcedMove);
    bot.off("death", onDeath);
    bot.off("whisper", onWhisper);
    bot.off("chat", onChat);
  };
}

export function addressesUsername(message: string, username: string): boolean {
  const words = message.toLowerCase().split(/[^a-z0-9_]+/u);
  return words.includes(username.toLowerCase());
}
