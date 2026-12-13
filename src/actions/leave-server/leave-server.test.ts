import assert from "node:assert/strict";
import test from "node:test";
import { createLeaveServerAction } from "./leave-server.js";

test("leaving hands the requested delay to the supervising host, and refuses without one", async () => {
  const requested: number[] = [];
  const supervised = createLeaveServerAction((rejoinAfterMs) => requested.push(rejoinAfterMs));
  assert.deepEqual(await supervised.execute(supervised.parse({ rejoin_after_s: 45 }), {}), {
    status: "succeeded",
    rejoinAfterSeconds: 45,
  });
  assert.deepEqual(await supervised.execute(supervised.parse({}), {}), { status: "succeeded", rejoinAfterSeconds: 30 });
  assert.deepEqual(requested, [45_000, 30_000]);
  assert.throws(() => supervised.parse({ rejoin_after_s: 5 }), "too short to be a deliberate leave");

  const unsupervised = createLeaveServerAction(undefined);
  const refused = await unsupervised.execute(unsupervised.parse({}), {});
  assert.equal(refused.status, "failed");
  assert.match("error" in refused ? refused.error : "", /LEAVE_UNAVAILABLE/);
});
