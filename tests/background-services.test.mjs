import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  ensureProcess,
  quickTunnelUrl,
} from "../scripts/background-services.mjs";

test("background recovery reuses existing listeners and running children", async () => {
  let starts = 0;
  const child = new EventEmitter();
  const options = {
    reachable: async () => true,
    start: () => {
      starts++;
      return child;
    },
    log: () => {},
    label: "Fixture",
  };
  const state = {};
  await ensureProcess(state, options);
  assert.equal(starts, 0);
  options.reachable = async () => false;
  await ensureProcess(state, options);
  await ensureProcess(state, options);
  assert.equal(starts, 1);
  child.emit("close", 0, null);
  await ensureProcess(state, options);
  assert.equal(starts, 2);
});

test("a failed spawn is logged and can retry after close", async () => {
  const messages = [],
    state = {};
  const child = new EventEmitter();
  await ensureProcess(state, {
    reachable: async () => false,
    start: () => child,
    log: (message) => messages.push(message),
    label: "Fixture",
  });
  child.emit("error", Error("ENOENT"));
  child.emit("close", -2, null);
  assert.equal(state.child, null);
  assert.ok(messages.some((message) => message.includes("ENOENT")));
});

test("public URL only accepts a single Quick Tunnel hostname", () => {
  assert.equal(
    quickTunnelUrl({ hostname: "test-example.trycloudflare.com" }),
    "https://test-example.trycloudflare.com",
  );
  for (const hostname of [
    null,
    "https://test.trycloudflare.com",
    "a.b.trycloudflare.com",
    "test.trycloudflare.com.evil.test",
    "test.trycloudflare.com/path",
    "-test.trycloudflare.com",
  ])
    assert.equal(quickTunnelUrl({ hostname }), null);
});
