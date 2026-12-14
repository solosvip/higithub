import assert from "node:assert/strict";
import { test } from "node:test";

import { EmbeddingError, createEmbedder, openVectors } from "../index.ts";

const configuration = {
  baseUrl: "https://vectors.example.com/v1/",
  model: "test-embedding",
  apiKey: "private-vector-key",
};

const answering = (body: unknown, status = 200) => {
  const requests: Array<{ url: string; body: unknown }> = [];
  const embed = createEmbedder(configuration, {
    fetch: async (url, init) => {
      requests.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as unknown,
      });
      return new Response(
        typeof body === "string" ? body : JSON.stringify(body),
        { status }
      );
    },
  });
  return { embed, requests };
};

test("按顺序拿回每段文字的向量，都换算成单位长度", async () => {
  const { embed, requests } = answering({
    data: [
      { index: 1, embedding: [0, 2] },
      { index: 0, embedding: [3, 4] },
    ],
  });
  const vectors = await embed(["第一段", "第二段"]);
  assert.deepEqual(requests, [
    {
      url: "https://vectors.example.com/v1/embeddings",
      body: { model: "test-embedding", input: ["第一段", "第二段"] },
    },
  ]);
  assert.deepEqual(
    vectors.map((vector) => [...vector].map((value) => value.toFixed(2))),
    [
      ["0.60", "0.80"],
      ["0.00", "1.00"],
    ]
  );
});

test("出错时带上服务商原话、遮住密钥，并分清值不值得再试", async () => {
  const kindOf = async (body: unknown, status: number) => {
    try {
      await answering(body, status).embed(["一段"]);
    } catch (error) {
      assert.ok(error instanceof EmbeddingError);
      return { kind: error.kind, message: error.message };
    }
    return assert.fail("应该报错");
  };
  const denied = await kindOf(
    { error: { message: "bad key private-vector-key" } },
    401
  );
  assert.equal(denied.kind, "setup");
  assert.match(denied.message, /HTTP 401.*bad key \*\*\*/u);
  assert.equal((await kindOf({ message: "slow down" }, 429)).kind, "later");
  assert.equal((await kindOf("upstream", 503)).kind, "later");
  assert.equal((await kindOf({ error: "too long" }, 400)).kind, "input");
  // 地址能通、但给的不是向量：少一个、空的、根本不是 JSON
  for (const body of [
    { data: [] },
    { data: [{ embedding: [] }] },
    { data: [{ embedding: ["甲"] }] },
    "<html>",
  ]) {
    assert.equal((await kindOf(body, 200)).kind, "setup");
  }
});

/** 一组和「问的那句」夹角已知的向量：第一个数就是相近程度 */
const query = Float32Array.from([1, 0]);
const near = (score: number) =>
  Float32Array.from([score, Math.sqrt(1 - score ** 2)]);

function filled(scores: number[]) {
  const vectors = openVectors(":memory:");
  vectors.save(
    "me",
    "model-a",
    scores.map((score, at) => ({
      id: 0,
      collectionId: at + 1,
      vector: near(score),
    }))
  );
  const all = new Set(scores.map((_, at) => at + 1));
  return { vectors, all };
}

// 三十个不相干的，分数在 0.40 到 0.49 之间晃
const ordinary = Array.from({ length: 30 }, (_, at) => 0.4 + (at % 10) / 100);

test("高出一大截的才算意思相近，最相近的在前；没有突出的就一个都不给", () => {
  const { vectors, all } = filled([...ordinary, 0.7, 0.8]);
  assert.deepEqual(vectors.closest("me", "model-a", all, query), [32, 31]);

  // 换一家打分普遍偏高的模型，规矩不变
  const high = filled([...ordinary.map((score) => score + 0.4), 0.99]);
  assert.deepEqual(
    high.vectors.closest("me", "model-a", high.all, query),
    [31]
  );

  const flat = filled(ordinary);
  assert.deepEqual(flat.vectors.closest("me", "model-a", flat.all, query), []);
});

test("只和同一个人、同一个模型、这一堆里的比", () => {
  const { vectors, all } = filled([...ordinary, 0.8]);
  assert.deepEqual(vectors.closest("me", "model-b", all, query), []);
  assert.deepEqual(vectors.closest("friend", "model-a", all, query), []);
  assert.deepEqual(
    vectors.closest(
      "me",
      "model-a",
      new Set([...all].filter((id) => id !== 31)),
      query
    ),
    []
  );
});

test("接口不收的记成算过，不参与比较；收藏删了向量跟着走", () => {
  const { vectors, all } = filled([...ordinary, 0.8]);
  vectors.save("me", "model-a", [{ id: 0, collectionId: 99, vector: null }]);
  const ready = vectors.ready("me", "model-a");
  assert.ok(ready.done.has(99));
  assert.deepEqual([...ready.rejected], [99]);
  assert.deepEqual(
    vectors.closest("me", "model-a", new Set([...all, 99]), query),
    [31]
  );
  vectors.forget(31);
  assert.deepEqual(vectors.closest("me", "model-a", all, query), []);
});

test("正在算的那条又排进来一次：算完旧的，新的还在队里", () => {
  const vectors = openVectors(":memory:");
  vectors.queue("me", [1, 2]);
  const [first] = vectors.next("me", 1);
  assert.ok(first);
  vectors.queue("me", [1]);
  vectors.save("me", "model-a", [{ ...first, vector: near(1) }]);
  assert.deepEqual([...vectors.queued("me")].sort(), [1, 2]);

  vectors.pause("me", "额度用完了");
  assert.deepEqual(vectors.waitingUsers(), []);
  vectors.resume("me");
  assert.deepEqual(vectors.waitingUsers(), ["me"]);
});
