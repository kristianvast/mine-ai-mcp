import { z } from "zod";

export const SEND_MESSAGE = "send_message" as const;
export const SEND_MESSAGE_DESCRIPTION =
  "Say one line, typed in public chat, spoken out loud in your own voice, or both. Chat is confirmed by its server echo and everyone on the server sees it. Voice is heard by players near you who run the voice setup, and as crackly radio when they are far away; players without it hear nothing. Commands and multiline messages are not accepted.";

export const MESSAGE_CHANNELS = ["chat", "voice", "both"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

const publicMessageSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\r\n]*$/u, "Message must contain exactly one line.")
  .refine((message) => !message.startsWith("/"), "Message must be public chat, not a command.")
  .describe("One public chat message, from 1 to 256 characters. Commands and line breaks are rejected.");

export const sendMessageInputSchema = z.strictObject({
  message: publicMessageSchema,
  via: z
    .enum(MESSAGE_CHANNELS)
    .default("chat")
    .describe("chat: typed in public chat. voice: spoken out loud. both: spoken and typed."),
  voice: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("The ElevenLabs voice to speak with, by name or voice id. Remembered for later lines until you pick another."),
});

export interface SendMessageRequest {
  readonly message: string;
  readonly via: MessageChannel;
  readonly voice?: string;
}

const spokenVoiceSchema = z.string().nullable().describe("The voice the line was queued with; null for chat or before a voice is picked.");

export const sendMessageResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("succeeded"), message: z.string(), via: z.enum(MESSAGE_CHANNELS), voice: spokenVoiceSchema }),
  z.strictObject({ status: z.literal("failed"), error: z.string(), message: z.string(), via: z.enum(MESSAGE_CHANNELS), voice: spokenVoiceSchema }),
]);

export type SendMessageResult = z.output<typeof sendMessageResultSchema>;

export const sendMessageOutcomes = {
  notObserved: (seconds: number) =>
    `[MESSAGE_NOT_OBSERVED] The bot did not observe its own public chat message within ${seconds} seconds.`,
  voiceUnavailable: "[VOICE_UNAVAILABLE] This host has no voice outbox, so nothing was spoken.",
  sendFailed: (cause: unknown) =>
    `[MESSAGE_SEND_FAILED] Mineflayer rejected the public chat message: ${cause instanceof Error ? cause.message : String(cause)}`,
} as const;
