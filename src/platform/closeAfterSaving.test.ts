import assert from "node:assert/strict";
import test from "node:test";
import { createCloseHandler } from "./closeAfterSaving";

test("a failed write keeps the window open and allows a successful retry", async () => {
  let attempts = 0;
  let closed = false;
  const reports: string[] = [];
  const close = createCloseHandler(
    async () => {
      if (++attempts === 1) throw new Error("write failed");
    },
    async () => {
      closed = true;
    },
    (reason) => reports.push(reason),
  );
  await close();
  assert.deepEqual(reports, ["error"]);
  assert.equal(closed, false);
  await close();
  assert.equal(closed, true);
});

test("a timed-out write cannot close the window after it eventually finishes", async () => {
  let finish!: () => void;
  const write = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let closed = false;
  const reports: string[] = [];
  const close = createCloseHandler(
    () => write,
    async () => {
      closed = true;
    },
    (reason) => reports.push(reason),
    5,
  );
  await close();
  finish();
  await write;
  assert.deepEqual(reports, ["timeout"]);
  assert.equal(closed, false);
  await close();
  assert.equal(closed, true);
});
