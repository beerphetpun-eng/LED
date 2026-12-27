import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { publicTunnelUrl } from "../shared/public-url.mjs";
import { createPublicHosting } from "../server/infrastructure/public-hosting.mjs";

test("current public access follows the saved tunnel URL without trusting paths, credentials or other hosts", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-public-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "public-url.txt"),
    hosting = createPublicHosting(file);
  assert.equal((await hosting.status()).publicUrl, null);
  await writeFile(file, "https://first-example.trycloudflare.com\n");
  assert.equal(
    (await hosting.status()).publicUrl,
    "https://first-example.trycloudflare.com",
  );
  await writeFile(file, "https://new-example.trycloudflare.com\n");
  assert.equal(
    (await hosting.status()).publicUrl,
    "https://new-example.trycloudflare.com",
  );
  for (const value of [
    "http://good.trycloudflare.com",
    "https://user@good.trycloudflare.com",
    "https://a.b.trycloudflare.com",
    "https://good.trycloudflare.com/path",
    "https://good.trycloudflare.com/?x=1",
    "javascript:alert(1)",
    "https://good.trycloudflare.com.evil.test",
  ])
    assert.equal(publicTunnelUrl(value), null);
  await writeFile(file, "https://evil.test");
  assert.equal((await hosting.status()).publicUrl, null);
});
