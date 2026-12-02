import test from "node:test";
import assert from "node:assert/strict";
import {
  createRemoteAccess,
  restrictHost,
} from "../server/presentation/remote-access.mjs";

test("Quick Tunnel proxy markers are trusted only on an actual loopback connection", () => {
  const remote = createRemoteAccess({
    allowQuickTunnels: true,
    requirePassword: false,
  });
  for (const address of [
    "198.51.100.5",
    "127.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
  ]) {
    const headers = {
      Host: "active-session.trycloudflare.com",
      "CF-Ray": "0123456789abcdef-BKK",
      "CF-Connecting-IP": "203.0.113.4",
      "X-Forwarded-For": "127.0.0.1",
    };
    let allowed = false,
      status;
    const response = {
      locals: {},
      set() {
        return this;
      },
      status(code) {
        status = code;
        return this;
      },
      json() {
        return this;
      },
    };
    restrictHost(remote)(
      { socket: { remoteAddress: address }, get: (name) => headers[name] },
      response,
      () => {
        allowed = true;
      },
    );
    if (address === "198.51.100.5") {
      assert.equal(allowed, false);
      assert.equal(status, 403);
    } else {
      assert.equal(allowed, true);
      assert.equal(
        response.locals.remoteOrigin,
        "https://active-session.trycloudflare.com",
      );
    }
  }
});

test("a malformed Quick Tunnel opt-in never silently opens access", () => {
  for (const settings of [
    {
      hostname: "fixed.example.test",
      requirePassword: false,
      allowQuickTunnels: "true",
    },
    { requirePassword: false, allowQuickTunnels: false },
    {
      hostname: "https://fixed.example.test",
      requirePassword: false,
      allowQuickTunnels: true,
    },
    { allowQuickTunnels: true },
  ])
    assert.throws(() => createRemoteAccess(settings), /Invalid configuration/);
  assert.equal(createRemoteAccess(undefined), null);
});

test("tunnel-only settings never admit a request with a missing Host header", () => {
  const remote = createRemoteAccess({
    allowQuickTunnels: true,
    requirePassword: false,
  });
  let denied = false,
    allowed = false;
  const response = {
    locals: {},
    status(code) {
      assert.equal(code, 403);
      denied = true;
      return this;
    },
    json() {
      return this;
    },
  };
  const headers = {
    "CF-Ray": "0123456789abcdef-BKK",
    "CF-Connecting-IP": "203.0.113.4",
  };
  restrictHost(remote)(
    { socket: { remoteAddress: "127.0.0.1" }, get: (name) => headers[name] },
    response,
    () => {
      allowed = true;
    },
  );
  assert.equal(allowed, false);
  assert.equal(denied, true);
});
