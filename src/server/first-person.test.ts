import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createViewFirstPersonAction } from "../actions/index.js";
import { ActionRunner } from "../runner/action-runner.js";
import { botFixture } from "../test-support/bot.js";
import { pixels } from "../test-support/png.js";
import { createMinecraftMcpServer } from "./mcp.js";

test("the camera returns an MCP image out of band and saves it without turning the bot", async (t) => {
  const bot = botFixture({ blocks: { "3,65,0": "red_concrete" } });
  const dir = mkdtempSync(join(tmpdir(), "first-person-"));
  const runner = new ActionRunner();
  const records: unknown[] = [];
  const server = createMinecraftMcpServer({
    actions: [createViewFirstPersonAction(bot, dir)], run: runner.run,
    notificationSummary: () => ({ unreadCount: 0 }),
    recordActionRequest: () => 1,
    recordActionResponse: (record) => { records.push(record); },
  }, bot.username);
  const client = new Client({ name: "camera-test", version: "1" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); rmSync(dir, { recursive: true, force: true }); });
  await server.connect(s);
  await client.connect(c);
  const call = (direction: { readonly look_at: { x: number; y: number; z: number } } | { readonly yaw: number; readonly pitch: number }) =>
    client.callTool({ name: "view_first_person", arguments: {
      rationale: "Check terrain east of the bot.", response_format: "json", max_size: 256, ...direction,
    } });

  const result = await call({ look_at: { x: 3.5, y: 65.62, z: 0.5 } });
  assert.equal(result.isError, false);
  assert.ok(Array.isArray(result.content));
  assert.equal(result.content.length, 1);
  const image = result.content[0];
  assert.equal(image.type, "image");
  assert.equal(image.mimeType, "image/png");
  const png = Buffer.from(image.data, "base64");
  const center = pixels({ png, width: 256, height: 144 })(128, 72);
  assert.ok(center[0] > 2 * Math.max(center[1], center[2]), `camera did not point east: ${center}`);
  assert.deepEqual(png, readFileSync(join(dir, "first-person.png")));
  assert.equal(JSON.stringify(result.structuredContent).includes(image.data), false);
  assert.equal(records.length, 1);
  assert.equal(JSON.stringify(records).includes(image.data), false);

  const angleResult = await call({ yaw: -90, pitch: 0 });
  assert.deepEqual(angleResult.content, result.content);
  assert.deepEqual([bot.entity.yaw, bot.entity.pitch], [0, 0]);
});
