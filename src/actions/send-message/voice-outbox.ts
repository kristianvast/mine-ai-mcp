/** Lines the bot chose to say out loud, for the local voice daemon to poll and speak. */
const MAX_VOICE_OUTBOX_ENTRIES = 50;

export interface OutgoingUtterance {
  readonly id: number;
  readonly observedAt: string;
  readonly text: string;
  /** The ElevenLabs voice name or id the bot picked; null until it picks one, so the daemon chooses. */
  readonly voice: string | null;
}

export interface VoiceOutbox {
  /** Queue one spoken line; a given voice is remembered for every later line. */
  say(text: string, voice?: string): OutgoingUtterance;
  since(lastId: number): { readonly latestId: number; readonly utterances: readonly OutgoingUtterance[] };
}

export function createVoiceOutbox(): VoiceOutbox {
  let nextId = 0;
  let voice: string | null = null;
  const entries: OutgoingUtterance[] = [];
  return {
    say(text, chosenVoice) {
      if (chosenVoice !== undefined) voice = chosenVoice;
      const entry: OutgoingUtterance = { id: ++nextId, observedAt: new Date().toISOString(), text, voice };
      entries.push(entry);
      if (entries.length > MAX_VOICE_OUTBOX_ENTRIES) entries.splice(0, entries.length - MAX_VOICE_OUTBOX_ENTRIES);
      return entry;
    },
    since(lastId) {
      return { latestId: nextId, utterances: entries.filter((entry) => entry.id > lastId) };
    },
  };
}
