import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Vec3 } from "vec3";
import { botFixture } from "../../test-support/bot.js";
import { executeDebugJavaScript } from "../debug-execute-javascript/debug-execute-javascript.js";
import { MAX_RUNNING_DAEMONS, type DaemonSnapshot } from "./contract.js";
import { createDaemons } from "./js-daemon.js";

function scriptDirs(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bot-scripts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = {
    own: { "greet.js": "// Greets by name, the bot's own version.\nreturn `own hello ${args.name}`;" },
    shared: {
      "greet.js": "return 'shared hello';",
      "double.js": "// Doubles args.n.\nreturn args.n * 2;",
      "chain.js": "return (await lib('double', { n: args.n })) + 1;",
    },
  };
  return Object.entries(scripts).map(([dir, files]) => {
    const full = path.join(root, dir);
    mkdirSync(full);
    for (const [file, code] of Object.entries(files)) writeFileSync(path.join(full, file), code);
    return full;
  });
}

/** A bot whose `probe.tick()` resolves `ticked` on the third call, so a test can await a running daemon. */
function tickingBot() {
  let ticks = 0;
  let markTicked!: () => void;
  const ticked = new Promise<void>((resolve) => (markTicked = resolve));
  const bot = botFixture(
    { position: new Vec3(0.5, 60, 0.5) },
    { once: () => undefined, stopDigging: () => undefined, probe: { tick: () => ++ticks === 3 && markTicked() } },
  );
  return { bot, ticked };
}

function endings() {
  const waiting = new Map<string, (snapshot: DaemonSnapshot) => void>();
  return {
    onEnd: (snapshot: DaemonSnapshot) => waiting.get(snapshot.name)?.(snapshot),
    ended: (name: string) => new Promise<DaemonSnapshot>((resolve) => waiting.set(name, resolve)),
  };
}

test("a program runs saved scripts by name with args, own scripts shadowing shared ones, and lists them", async (t) => {
  const dirs = scriptDirs(t);
  const { bot } = tickingBot();
  const result = await executeDebugJavaScript(
    bot,
    {
      code: "return { greet: await lib('greet', { name: 'Ada' }), chain: await lib('chain', { n: 20 }), names: lib.list().map((s) => s.name + ':' + s.summary) };",
      timeout_ms: 5_000,
    },
    undefined,
    dirs,
  );
  assert.equal(result.status, "succeeded");
  assert.match(result.execution.value, /greet: 'own hello Ada'/);
  assert.match(result.execution.value, /chain: 41/);
  assert.match(result.execution.value, /'chain:', 'double:Doubles args\.n\.', "greet:Greets by name, the bot's own version\."/);

  const missing = await executeDebugJavaScript(bot, { code: "return lib('nope');", timeout_ms: 5_000 }, undefined, dirs);
  assert.equal(missing.status, "failed");
  if (missing.status === "failed") assert.match(missing.error, /No script named nope/);
});

test("a daemon keeps running in the background, logs, and ends at its next sleep when stopped", async (t) => {
  const { bot, ticked } = tickingBot();
  const { onEnd, ended } = endings();
  const daemons = createDaemons(bot, scriptDirs(t), onEnd);
  daemons.start({
    name: "ticker",
    code: "let n = 0; while (true) { console.log('tick', n++); bot.probe.tick(); await sleep(1); }",
  });
  await ticked;
  const [running] = daemons.list();
  assert.equal(running?.status, "running");
  assert.match(running?.logs[0] ?? "", /tick 0/);
  assert.throws(() => daemons.start({ name: "ticker", code: "return 1;" }), /already running/);

  const stopped = ended("ticker");
  daemons.stop("ticker");
  const snapshot = await stopped;
  assert.equal(snapshot.status, "stopped");
  assert.match(snapshot.error ?? "", /Stopped by daemon_stop/);
});

test("a daemon can run a saved script and report its value, and the running count is capped", async (t) => {
  const { bot } = tickingBot();
  const { onEnd, ended } = endings();
  const daemons = createDaemons(bot, scriptDirs(t), onEnd);
  const finished = ended("once");
  daemons.start({ name: "once", script: "double", args: { n: 21 } });
  const snapshot = await finished;
  assert.equal(snapshot.status, "finished");
  assert.equal(snapshot.value, "42");

  for (let index = 0; index < MAX_RUNNING_DAEMONS; index += 1) {
    daemons.start({ name: `loop${index}`, code: "while (true) await sleep(5);" });
  }
  assert.throws(() => daemons.start({ name: "one-too-many", code: "return 1;" }), /daemons are already running/);
  const stopping = Array.from({ length: MAX_RUNNING_DAEMONS }, (_, index) => ended(`loop${index}`));
  for (let index = 0; index < MAX_RUNNING_DAEMONS; index += 1) daemons.stop(`loop${index}`);
  assert.deepEqual((await Promise.all(stopping)).map((daemon) => daemon.status), Array(MAX_RUNNING_DAEMONS).fill("stopped"));
});
