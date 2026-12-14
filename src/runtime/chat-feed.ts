/** Chat heard from other players, for a supervisor to poll; teammates' messages are flagged rather than dropped. */
const MAX_CHAT_FEED_ENTRIES = 100;
const DEFAULT_TEAMMATE_BOTS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

export interface IncomingChatMessage {
  readonly id: number;
  readonly observedAt: string;
  readonly username: string;
  /** `voice` is speech heard through the local voice daemon, already transcribed. */
  readonly channel: "chat" | "whisper" | "voice";
  readonly message: string;
  readonly addressed: boolean;
  /** Sent by another bot of the team rather than a human, so a supervisor can deliver it less urgently. */
  readonly teammate: boolean;
}

export function teammateBotSet(raw = process.env.TEAMMATE_BOTS): ReadonlySet<string> {
  if (!raw || raw.trim().length === 0) return new Set(DEFAULT_TEAMMATE_BOTS);
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
}

export function isTeammateBot(username: string): boolean {
  return teammateBotSet().has(username.toLowerCase());
}

export function createChatFeed() {
  let nextId = 0;
  const entries: IncomingChatMessage[] = [];
  return {
    record(input: Omit<IncomingChatMessage, "id">): IncomingChatMessage {
      const entry: IncomingChatMessage = { ...input, id: ++nextId };
      entries.push(entry);
      if (entries.length > MAX_CHAT_FEED_ENTRIES) {
        entries.splice(0, entries.length - MAX_CHAT_FEED_ENTRIES);
      }
      return entry;
    },
    since(lastId: number): { readonly latestId: number; readonly messages: readonly IncomingChatMessage[] } {
      return {
        latestId: nextId,
        messages: entries.filter((entry) => entry.id > lastId),
      };
    },
  };
}
