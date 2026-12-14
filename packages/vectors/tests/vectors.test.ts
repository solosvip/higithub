import assert from "node:assert/strict";
import { test } from "node:test";

import { EmbeddingError, createEmbedder, openVectors } from "../index.ts";

const configuration = {
  baseUrl: "https://vectors.example.com/v1/",
  model: "test-embedding",
  apiKey: "private-vector-key",
};

const answering = (body: unknown, status = 200, settings = configuration) => {
  const requests: Array<{ url: string; body: unknown }> = [];
  const keys: Array<[string | null, string | null]> = [];
  const embed = createEmbedder(settings, {
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      keys.push([headers.get("authorization"), headers.get("x-goog-api-key")]);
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
  return { embed, requests, keys };
};

test("按顺序拿回每段文字的向量，都换算成单位长度", async () => {
  const { embed, requests } = answering({
    data: [
      { index: 1, embedding: [0, 2] },
      { index: 0, embedding: [3, 4] },
    ],
  });
  const vectors = await embed(["第一段", "第二段"], "document");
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
      await answering(body, status).embed(["一段"], "document");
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
  // Gemini 密钥不对、地区不让用时回的也是 400，不能当成「这段文字不收」
  for (const error of [
    {
      message: "API key not valid. Please pass a valid API key.",
      status: "INVALID_ARGUMENT",
      details: [{ reason: "API_KEY_INVALID" }],
    },
    {
      message: "User location is not supported for the API use.",
      status: "FAILED_PRECONDITION",
    },
  ]) {
    assert.equal((await kindOf({ error }, 400)).kind, "setup", error.message);
  }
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

test("Gemini 的地址自动换成它自己的写法，一段一个请求，收藏和搜索分开标明", async () => {
  const ask = async (
    baseUrl: string,
    model: string,
    purpose: "document" | "query" = "document"
  ) => {
    const { embed, requests, keys } = answering(
      { embeddings: [{ values: [3, 4] }, { values: [0, 2] }] },
      200,
      { ...configuration, baseUrl, model }
    );
    const vectors = await embed(["甲", "乙"], purpose);
    assert.deepEqual(
      vectors.map(([first]) => first?.toFixed(2)),
      ["0.60", "0.00"]
    );
    assert.deepEqual(keys, [[null, configuration.apiKey]], "密钥放对地方");
    const { url, body } = requests[0] ?? {};
    return { url, ...(body as { requests: unknown[] }) };
  };
  const google = "https://generativelanguage.googleapis.com";
  const url = `${google}/v1beta/models/gemini-embedding-2:batchEmbedContents`;
  const part = (text: string) => ({
    model: "models/gemini-embedding-2",
    content: { parts: [{ text }] },
  });

  // 从 Google 文档里能抄到的几种地址都认
  for (const pasted of [
    google,
    `${google}/v1beta`,
    `${google}/v1beta/openai/`,
    `${google}/v1beta/models/gemini-embedding-2:embedContent`,
  ]) {
    assert.deepEqual(
      await ask(pasted, "gemini-embedding-2"),
      {
        url,
        requests: [
          part("title: none | text: 甲"),
          part("title: none | text: 乙"),
        ],
      },
      pasted
    );
  }
  assert.deepEqual(
    (await ask(google, "models/gemini-embedding-2", "query")).requests[0],
    part("task: search result | query: 甲")
  );

  // 上一代不看文字里的标记，用单独一项；中转站转 Gemini 写法的也走这条
  const older = { content: { parts: [{ text: "甲" }] } };
  const relay = "https://relay.example.com/gemini/v1beta";
  const model = "models/gemini-embedding-001";
  const first = await ask(relay, "gemini-embedding-001");
  assert.equal(first.url, `${relay}/${model}:batchEmbedContents`);
  assert.deepEqual(first.requests[0], {
    ...older,
    model,
    taskType: "RETRIEVAL_DOCUMENT",
  });
  assert.deepEqual(
    (await ask(relay, "gemini-embedding-001", "query")).requests[0],
    { ...older, model, taskType: "RETRIEVAL_QUERY" }
  );
});

test("一批被揉成一个向量给回来：说清对不上，让后台改成一段一段问", async () => {
  const { embed } = answering({ data: [{ embedding: [3, 4] }] });
  await assert.rejects(embed(["甲", "乙"], "document"), {
    kind: "input",
    message: "向量接口的结果对不上：给了 2 段文字，回了 1 个向量",
  });
  assert.equal((await embed(["甲"], "document")).length, 1);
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
