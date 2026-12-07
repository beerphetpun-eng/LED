import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createFacebookRowContexts } from "../server/infrastructure/facebook-row-context.mjs";
import { facebookPropertyMatch } from "../server/domain/facebook-property-match.mjs";
test("row corroboration is hash-bound, cached across restarts and failures retain retry state", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-context-test-"));
  t.after(async () => {
    assert(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
    await rm(dir, { recursive: true, force: true });
  });
  const url = "/evidence/fb-1.jpg",
    file = path.join(dir, "fb-1.jpg");
  await writeFile(file, "first original");
  const property = {
    id: "one",
    caseNumber: "ผบE6586/66",
    assetSequence: "43 - 1",
    plaintiff: "บริษัท สหพานิช เชียงใหม่ จำกัด",
  };
  const row = {
    top: 100,
    caseNumber: "ผบE586/66",
    sequence: "43",
    plaintiff: "บ.สหพานิชเชียงใหม่",
    box: { x: 0.1, y: 0.2, width: 0.2, height: 0.03 },
    verified: true,
  };
  const records = new Map(),
    reports = [];
  let attempts = 0,
    now = 1000;
  const options = {
    evidencePath: dir,
    read: async (url) => records.get(url),
    write: async (url, record) => records.set(url, structuredClone(record)),
    clock: () => now,
    report: async (url, message) => reports.push(message),
    recognize: async () => {
      attempts++;
      return [row];
    },
  };
  const contexts = createFacebookRowContexts(options);
  await contexts.ensure(url, [row], [property]);
  assert.equal(
    facebookPropertyMatch(await contexts.verify(url, { column: {} }), property)
      .method,
    "sequence_plaintiff",
  );
  const restarted = createFacebookRowContexts(options);
  await restarted.ensure(url, [row], [property]);
  assert.equal(attempts, 1);
  const competing = createFacebookRowContexts({
    ...options,
    candidates: async () => [
      property,
      { ...property, id: "other", caseNumber: row.caseNumber },
    ],
  });
  assert.equal(
    facebookPropertyMatch(
      await competing.verify(url, { column: {} }),
      property,
    ),
    null,
    "a newly synced competing exact case invalidates cached qualification",
  );
  await writeFile(file, "changed original");
  assert.equal(
    facebookPropertyMatch(
      await restarted.verify(url, { column: {} }),
      property,
    ),
    null,
  );
  const failing = createFacebookRowContexts({
    ...options,
    recognize: async () => {
      attempts++;
      throw Error("OCR failed");
    },
  });
  await failing.ensure(url, [row], [property]);
  await failing.ensure(url, [row], [property]);
  assert.equal(attempts, 2);
  assert.equal(reports.at(-1), "OCR failed");
  now += 15 * 60000;
  await failing.ensure(url, [row], [property]);
  assert.equal(attempts, 3);
  assert.equal(records.get(url).rows[0].attempts, 2);
  assert.equal(
    facebookPropertyMatch(await failing.verify(url, { column: {} }), property),
    null,
  );
  await assert.rejects(
    contexts.ensure("/evidence/../outside.jpg", [row], [property]),
    /ชื่อภาพ/,
  );
});
