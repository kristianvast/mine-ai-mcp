import type { Bot } from "mineflayer";
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRunner } from "../../runner/action-runner.js";
import { botFixture } from "../../test-support/bot.js";
import {
  createSendMessageAction,
  createVoiceOutbox,
  formatSendMessageResult,
  sendMessageInputSchema,
} from "./index.js";

function chatBot(send: (bot: Bot, message: string) => void): Bot {
  const bot = botFixture({ username: "MineAI" });
  bot.chat = (message) => send(bot, message);
  return bot;
}

test("refuses a command or a line Mineflayer would split into several chat messages", () => {
  for (const message of ["/say hidden command", "first\nsecond", "x".repeat(257)]) {
    assert.throws(() => sendMessageInputSchema.parse({ message }));
  }
});

test("succeeds only after observing the bot's exact public chat echo", async () => {
  const sent: string[] = [];
  const bot = chatBot((chatBot, message) => {
    sent.push(message);
    chatBot.emit("chat", "SomeoneElse", message, null, {} as never, null);
    chatBot.emit("chat", chatBot.username, `${message}!`, null, {} as never, null);
    chatBot.emit("chat", chatBot.username, message, null, {} as never, null);
  });

  const action = createSendMessageAction(bot);
  const output = await new ActionRunner().run(action, { message: "Hello Alex" });

  assert.deepEqual(sent, ["Hello Alex"]);
  assert.deepEqual(output.result, { status: "succeeded", message: "Hello Alex", via: "chat", voice: null });
  assert.equal(bot.listenerCount("chat"), 0);
  assert.equal(action.annotations?.idempotentHint, false);
  assert.match(formatSendMessageResult({ status: "succeeded", message: "Hello Alex", via: "chat", voice: null }), /echo observed/);
});

test("voice queues the line for the daemon without touching public chat, and remembers the voice", async () => {
  const sent: string[] = [];
  const bot = chatBot((_bot, message) => sent.push(message));
  const outbox = createVoiceOutbox();
  const action = createSendMessageAction(bot, outbox);

  const first = await new ActionRunner().run(action, { message: "Over here!", via: "voice", voice: "Rachel" });
  const second = await new ActionRunner().run(action, { message: "Follow me", via: "voice" });

  assert.deepEqual(sent, []);
  assert.deepEqual(first.result, { status: "succeeded", message: "Over here!", via: "voice", voice: "Rachel" });
  assert.deepEqual(second.result, { status: "succeeded", message: "Follow me", via: "voice", voice: "Rachel" });
  const { latestId, utterances } = outbox.since(0);
  assert.equal(latestId, 2);
  assert.deepEqual(utterances.map(({ text, voice }) => ({ text, voice })), [
    { text: "Over here!", voice: "Rachel" },
    { text: "Follow me", voice: "Rachel" },
  ]);
  assert.deepEqual(outbox.since(2).utterances, []);
});

test("both speaks the line and confirms its public chat echo", async () => {
  const bot = chatBot((chatBot, message) => chatBot.emit("chat", chatBot.username, message, null, {} as never, null));
  const outbox = createVoiceOutbox();

  const output = await new ActionRunner().run(createSendMessageAction(bot, outbox), { message: "Hi all", via: "both" });

  assert.deepEqual(output.result, { status: "succeeded", message: "Hi all", via: "both", voice: null });
  assert.equal(outbox.since(0).utterances[0]?.text, "Hi all");
});

test("voice fails plainly on a host without a voice outbox", async () => {
  const bot = chatBot(() => assert.fail("must not chat"));

  const output = await new ActionRunner().run(createSendMessageAction(bot), { message: "Hello", via: "voice" });

  assert.equal(output.result.status, "failed");
  assert.match("error" in output.result ? output.result.error : "", /VOICE_UNAVAILABLE/);
});

test("reports a Mineflayer send refusal with action-owned evidence", async () => {
  const bot = chatBot(() => {
    throw new Error("chat disabled");
  });

  const output = await new ActionRunner().run(createSendMessageAction(bot), { message: "Hello" });

  assert.equal(output.result.status, "failed");
  assert.match("error" in output.result ? output.result.error : "", /MESSAGE_SEND_FAILED.*chat disabled/);
  assert.equal("message" in output.result ? output.result.message : null, "Hello");
  assert.equal(bot.listenerCount("chat"), 0);
});

test("releases its echo listener when the caller cancels", async () => {
  const bot = chatBot(() => {});
  const controller = new AbortController();
  const pending = new ActionRunner().run(
    createSendMessageAction(bot),
    { message: "Hello" },
    controller.signal,
  );
  controller.abort(new Error("stop waiting for chat"));

  const output = await pending;
  assert.equal(output.result.status, "cancelled");
  assert.equal(bot.listenerCount("chat"), 0);
});
