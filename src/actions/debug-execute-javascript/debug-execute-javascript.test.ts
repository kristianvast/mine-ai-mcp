import assert from "node:assert/strict";
import test from "node:test";
import { Vec3 } from "vec3";
import { botFixture } from "../../test-support/bot.js";
import { executeDebugJavaScript, formatDebugExecuteJavaScriptResult } from "./debug-execute-javascript.js";

test("executes awaited code with the live bot, Vec3, and captured console in scope", async () => {
  const bot = botFixture({ blocks: { "1,60,0": "spruce_log" }, position: new Vec3(0.5, 60, 0.5) });
  const result = await executeDebugJavaScript(bot, {
    code: [
      "const target = bot.blockAt(new Vec3(1, 60, 0));",
      "await Promise.resolve();",
      "console.log('target', target.name, target.position);",
      "return { name: target.name, distance: bot.entity.position.distanceTo(target.position) };",
    ].join("\n"),
    timeout_ms: 5_000,
  });

  assert.equal(result.status, "succeeded");
  assert.match(result.execution.value, /name: 'spruce_log'/);
  assert.match(result.execution.value, /distance:/);
  assert.match(result.execution.logs[0] ?? "", /target spruce_log Vec3/);
  const markdown = formatDebugExecuteJavaScriptResult(result);
  assert.match(markdown, /### Return value/);
  assert.match(markdown, /### Console/);
  assert.match(markdown, /target spruce_log Vec3/);
});

test("returns the debug stack and prior console output when the program throws", async () => {
  const result = await executeDebugJavaScript(botFixture({ position: new Vec3(0.5, 60, 0.5) }), {
    code: "console.warn('before failure'); throw new Error('diagnostic boom');",
    timeout_ms: 5_000,
  });

  assert.equal(result.status, "failed");
  if (result.status === "failed") {
    assert.match(result.error, /diagnostic boom/);
    assert.match(result.error, /debug_execute_javascript\.mcp\.js/);
    assert.deepEqual(result.execution.logs, ["[warn] before failure"]);
  }
});

test("foreground JavaScript receives an act refusal directing it to a daemon", async () => {
  const result = await executeDebugJavaScript(botFixture({ position: new Vec3(0.5, 60, 0.5) }), {
    code: "const reply = await act('navigate', { x: 1, y: 60, z: 0 }); return `${reply.state}:${reply.code}: ${reply.error}`;",
    timeout_ms: 5_000,
  });
  assert.equal(result.status, "succeeded");
  assert.match(result.execution.value, /refused:PROGRAM_FOREGROUND_HELD:.*Use daemon_start/);
});

/**
 * A bot whose waitForTicks yields to the timer queue, as the real one does, and
 * that resolves `ended` when the program's finally block runs.
 */
function runawayBot() {
  let markEnded!: () => void;
  const ended = new Promise<void>((resolve) => (markEnded = resolve));
  const released: string[] = [];
  const bot = botFixture(
    { position: new Vec3(0.5, 60, 0.5) },
    {
      waitForTicks: () => new Promise<void>((resolve) => setTimeout(resolve, 1)),
      stopDigging: () => released.push("digging"),
      program: { set ended(_value: boolean) { markEnded(); } },
    },
  );
  const code = "try { while (true) await bot.waitForTicks(1); } finally { bot.program.ended = true; }";
  return { bot, code, ended, released };
}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(`not settled within ${ms} ms`)), ms))]);
}

test("a program that runs past its timeout is stopped, ends at its next bot call, and releases the body", async () => {
  const { bot, code, ended, released } = runawayBot();
  const result = await within(executeDebugJavaScript(bot, { code, timeout_ms: 20 }), 2_000);
  assert.equal(result.status, "failed");
  if (result.status === "failed") assert.match(result.error, /DEBUG_TIMEOUT/);
  assert.deepEqual(released, ["digging"]);
  await within(ended, 2_000);
});

test("cancelling a running program stops it as cancelled", async () => {
  const { bot, code, ended, released } = runawayBot();
  const controller = new AbortController();
  const running = executeDebugJavaScript(bot, { code, timeout_ms: 60_000 }, controller.signal);
  controller.abort(new Error("operator cancelled"));
  const result = await within(running, 2_000);
  assert.equal(result.status, "cancelled");
  if (result.status === "cancelled") assert.match(result.error, /operator cancelled/);
  assert.deepEqual(released, ["digging"]);
  await within(ended, 2_000);
});
