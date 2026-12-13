import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { Bot } from "mineflayer";
import nbt from "prismarine-nbt";
import { observeCombatPackets } from "../diagnostics/combat-packets.js";
import { IncidentRecorder } from "../diagnostics/incident-recorder.js";
import { observePlayerEvents } from "../runtime/player-events.js";
import { botFixture } from "../test-support/bot.js";
import { paperCraftBot } from "../test-support/paper-crafting.js";
import { temporaryBotData } from "../test-support/bot-data.js";
import { createChatFeed } from "../runtime/chat-feed.js";
import { attachPaper263Fixes } from "./paper-26-3.js";
import { attachPaperCrafting } from "./paper-crafting.js";

test("Paper crafting acknowledges grid clicks and refreshes the real ingredients between applications", async () => {
  const { bot, confirmations, expected } = paperCraftBot();
  attachPaperCrafting(bot);
  const planks = bot.registry.itemsByName.oak_planks!;
  const [recipe] = bot.recipesAll(planks.id, null, null);
  await bot.craft(recipe, 1);
  await bot.craft(recipe, 1);
  assert.deepEqual(confirmations, [4, 0, -999, 4, 0, -999]);
  assert.deepEqual(expected, []);
  assert.equal(bot.inventory.count(planks.id, null), 8);
});

test("answers AuthMe pre-join dialog with anonymousNbt and resyncs inventory before equip", async (t) => {
  const prevPassword = process.env.MINECRAFT_PASSWORD;
  process.env.MINECRAFT_PASSWORD = "test-secret-password";
  t.after(() => {
    if (prevPassword === undefined) delete process.env.MINECRAFT_PASSWORD;
    else process.env.MINECRAFT_PASSWORD = prevPassword;
  });

  const writes: Array<{ name: string; params: Record<string, unknown> }> = [];
  const client = Object.assign(new EventEmitter(), {
    write(name: string, params: Record<string, unknown>) {
      writes.push({ name, params });
      if (name === "window_click") {
        queueMicrotask(() => client.emit("window_items", { windowId: 0 }));
      }
    },
  });

  const equipped: unknown[] = [];
  const bot = botFixture(
    { username: "Friday" },
    {
      _client: client,
      currentWindow: null,
      registry: { version: { ">=": () => true } },
      equip: async (item: unknown) => {
        equipped.push(item);
      },
      chat: () => {},
    },
  );
  const logs: string[] = [];
  attachPaper263Fixes(bot, {
    stdout: (line) => logs.push(line),
    stderr: (line) => logs.push(line),
  });

  client.emit("show_dialog", {
    dialog: {
      value: {
        actions: { value: { value: [{ action: { value: { id: { value: "authme:login/submit" } } } }] } },
        inputs: { value: { value: [{ key: { value: "password" } }] } },
      },
    },
  });

  const clickAction = writes.find((w) => w.name === "custom_click_action");
  assert.ok(clickAction, "should emit custom_click_action for AuthMe dialog");
  assert.equal(clickAction.params.id, "authme:login/submit");
  assert.ok(Buffer.isBuffer(clickAction.params.nbt));
  const decoded = nbt.protos.big.parsePacketBuffer("anonymousNbt", clickAction.params.nbt).data;
  assert.equal(decoded.value.password.value, "test-secret-password");
  assert.equal(logs.some((line) => line.includes("test-secret-password")), false, "password must never be logged");

  bot.emit("login");
  await bot.equip({ name: "iron_pickaxe" } as never, "hand");
  const resync = writes.find((w) => w.name === "window_click");
  assert.ok(resync, "equip must trigger inventory resync");
  assert.equal(resync.params.stateId, 0x7fffffff);
  assert.equal(resync.params.slot, -999);
  assert.equal(equipped.length, 1);

  assert.throws(() => bot.chat("/spawn"), /Commands starting with/);

  assert.doesNotThrow(() => client.emit("error", new Error("PartialReadError: Read error for undefined")));
});

test("answers AuthMe chat login prompts from the server once per interval, never player chat", (t) => {
  const prevPassword = process.env.MINECRAFT_PASSWORD;
  process.env.MINECRAFT_PASSWORD = "test-secret-password";
  t.after(() => {
    if (prevPassword === undefined) delete process.env.MINECRAFT_PASSWORD;
    else process.env.MINECRAFT_PASSWORD = prevPassword;
  });
  const sent: string[] = [];
  const client = Object.assign(new EventEmitter(), { write: () => {} });
  const bot = botFixture(
    { username: "Friday" },
    { _client: client, chat: (message: string) => sent.push(message) },
  );
  const logs: string[] = [];
  attachPaper263Fixes(bot, { stdout: (line) => logs.push(line), stderr: (line) => logs.push(line) });
  bot.emit("login");

  bot.emit("messagestr", "Vastbyte: type /login now", "chat", {} as never);
  assert.deepEqual(sent, []);
  const prompt = "Please, login with the command: /login <password>";
  bot.emit("messagestr", prompt, "system", {} as never);
  bot.emit("messagestr", prompt, "system", {} as never);
  assert.deepEqual(sent, ["/login test-secret-password"]);
  assert.equal(logs.some((line) => line.includes("test-secret-password")), false, "password must never be logged");
});

test("forwards human and teammate chat to the feed, flagging which bots are teammates", (t) => {
  const bot = botFixture({ username: "Friday" });
  const data = temporaryBotData({ botId: "Friday", closeAfter: t });
  const feed = createChatFeed();
  const stop = observePlayerEvents(bot, data, () => undefined, {
    onIncomingMessage: (entry) => feed.record(entry),
  });
  t.after(stop);

  bot.emit("chat", "Thursday", "Hey Friday, want to mine?", null, {} as never, null);
  bot.emit("chat", "Saturday", "Friday check this out", null, {} as never, null);
  bot.emit("chat", "Vastbyte", "Friday how are you doing?", null, {} as never, null);

  const page = feed.since(0);
  assert.deepEqual(
    page.messages.map((entry) => [entry.username, entry.teammate, entry.addressed]),
    [
      ["Thursday", true, true],
      ["Saturday", true, true],
      ["Vastbyte", false, true],
    ],
  );
});

test("observes shifted release-use-item status 6 on Minecraft 26.x", () => {
  const client = Object.assign(new EventEmitter(), {
    write: (_name: string, _params: unknown) => {},
  });
  const bot = botFixture(
    { username: "Friday" },
    {
      _client: client,
      supportFeature: (name: string) => name === "playerActionHasChangeDestroyDirection",
    },
  );
  const recorder = new IncidentRecorder(
    { instanceId: "Friday", source: { kind: "unavailable", reason: "test" } },
    async () => ({
      incidentId: "x",
      trigger: "operator" as const,
      requestId: null,
      precedingRequestId: null,
      artifact: { kind: "failed" as const, error: "unused" },
    }),
    () => {},
  );
  using observer = observeCombatPackets(bot as Bot, recorder, 8);
  client.write("block_dig", { status: 6, sequence: 7 });
  assert.equal(observer.snapshot().lastItemCommand?.packet, "block_dig");
});
