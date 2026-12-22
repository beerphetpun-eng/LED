import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { tagName, tagAssignment } from "../server/domain/tags.mjs";
import { createTagService } from "../server/application/tag-service.mjs";
import { filterProperties } from "../server/domain/catalog.mjs";
import { tagFilters, matchesTag } from "../shared/tag-filter.mjs";
import { createCatalogHttp } from "../server/presentation/catalog-http.mjs";

const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const c = "33333333-3333-4333-8333-333333333333";
test("tag names normalize whitespace and preserve literal text with a bounded Unicode length", () => {
  assert.deepEqual(tagName({ name: "  ไม่มีทางออก\n  น่าสนใจ  " }), {
    name: "ไม่มีทางออก น่าสนใจ",
    key: "ไม่มีทางออก น่าสนใจ",
  });
  assert.equal(tagName({ name: " HOT " }).key, "hot");
  assert.equal(
    tagName({ name: "<img onerror=alert(1)>" }).name,
    "<img onerror=alert(1)>",
  );
  assert.equal([...tagName({ name: "🌟".repeat(80) }).name].length, 80);
  for (const input of [
    null,
    [],
    {},
    { name: "  " },
    { name: "\u200b\u200d" },
    { name: "x".repeat(81) },
    { name: "\u0000abc" },
    { name: "x", color: "red" },
  ])
    assert.throws(() => tagName(input));
});
test("assignment accepts one ID or explicit removal, and never accepts multiple tags or user-field edits", () => {
  assert.equal(tagAssignment({ tagId: a }), a);
  assert.equal(tagAssignment({ tagId: null }), null);
  for (const input of [
    {},
    { tagId: [a, b] },
    { tagId: "" },
    { tagId: a, comment: "lost" },
    null,
  ])
    assert.throws(() => tagAssignment(input));
});
test("multi-tag inclusion is OR, exclusions retain untagged properties, and both modes compose", () => {
  const props = [null, { id: a }, { id: b }, { id: c }].map((tag, i) => ({
    id: String(i),
    tag,
    price: 100,
    areaSqWa: 10,
  }));
  const ids = (f) => filterProperties(props, f).map((p) => p.id);
  assert.deepEqual(ids({ includeTags: `${a},${b}` }), ["1", "2"]);
  assert.deepEqual(ids({ excludeTags: `${a},${b}` }), ["0", "3"]);
  assert.deepEqual(ids({ includeTags: `${a},${b}`, excludeTags: c }), [
    "1",
    "2",
  ]);
  assert.deepEqual(ids({}), ["0", "1", "2", "3"]);
  assert.deepEqual(ids({ includeTags: a, maxPrice: "99" }), []);
  assert.equal(matchesTag({}, tagFilters({ excludeTags: a })), true);
  assert.deepEqual(tagFilters({ includeTags: `${a},${a}` }).include, [a]);
  for (const filters of [
    { includeTags: "arbitrary" },
    { excludeTags: [a, b] },
    { includeTags: a, excludeTags: a },
  ])
    assert.throws(() => tagFilters(filters));
});
test("tag application use case validates before calling infrastructure", async () => {
  const calls = [];
  const service = createTagService({
    repository: {
      create: (name) => calls.push(name),
      assign: (...args) => calls.push(args),
      remove: (id) => calls.push(id),
      list: () => [],
    },
  });
  assert.throws(() => service.assign("wrong", { tagId: a }));
  assert.throws(() => service.create({ name: "" }));
  assert.throws(() => service.remove("wrong"));
  assert.equal(calls.length, 0);
  await service.create({ name: "  HOT  " });
  await service.assign("a".repeat(32), { tagId: null });
  assert.deepEqual(calls, [
    { name: "HOT", key: "hot" },
    ["a".repeat(32), null],
  ]);
});
test("tag HTTP routes expose CRUD and single assignment while enforcing existing write guards", async (t) => {
  const calls = [];
  const tags = createTagService({
    repository: {
      list: async () => [{ id: a, name: "ไม่มีทางออก", count: 1 }],
      create: async (value) => {
        calls.push(value);
        return { id: b, name: value.name, count: 0 };
      },
      remove: async (id) => {
        calls.push(id);
        return { id };
      },
      assign: async (id, tagId) => {
        calls.push([id, tagId]);
        return { tag: tagId ? { id: tagId, name: "ไม่มีทางออก" } : null };
      },
    },
  });
  const app = createCatalogHttp({
    repository: { alert: async () => {} },
    tags,
    root: tmpdir(),
    evidencePath: tmpdir(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${server.address().port}/api`;
  const send = (path, method, body, extra = {}) =>
    fetch(url + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Land-Radar": "1",
        ...extra,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await (await fetch(url + "/tags")).json()).items.length, 1);
  assert.equal((await send("/tags", "POST", { name: "น่าสนใจ" })).status, 201);
  assert.equal(
    (await send(`/properties/${"a".repeat(32)}/tag`, "PUT", { tagId: a }))
      .status,
    200,
  );
  assert.deepEqual(
    await (
      await send(`/properties/${"a".repeat(32)}/tag`, "PUT", { tagId: null })
    ).json(),
    { tag: null },
  );
  assert.equal((await send(`/tags/${a}`, "DELETE")).status, 200);
  const count = calls.length;
  assert.equal(
    (await send("/tags", "POST", { name: "x" }, { "X-Land-Radar": "0" }))
      .status,
    403,
  );
  assert.equal(
    (
      await send(`/tags/${a}`, "DELETE", undefined, {
        Origin: "https://evil.example",
      })
    ).status,
    403,
  );
  assert.equal(
    (await send(`/properties/${"a".repeat(32)}/tag`, "PUT", { tagId: [a, b] }))
      .status,
    400,
  );
  assert.equal((await send("/tags/wrong", "DELETE")).status, 400);
  assert.equal(calls.length, count);
});
