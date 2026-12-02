import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ImageGenerationError,
  coverPrompt,
  createImageGenerator,
  defaultCoverPromptTemplate,
} from "../index.ts";

const configuration = {
  baseUrl: "https://api.example.com/v1/",
  model: "test-image-model",
  apiKey: "image-key",
};
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

type Call = { url: string; init: RequestInit | undefined };

/** 按顺序回应每一次请求；记下请求了什么 */
function fakeFetch(
  responses: Array<(call: Call) => Response | Promise<Response>>
) {
  const calls: Call[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    const respond = responses[calls.length - 1];
    assert.ok(respond, `多出来一次请求：${call.url}`);
    return respond(call);
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

test("提示词：作者长期在用、对比后定下来的封面提示词（第 3 版）", () => {
  assert.equal(
    coverPrompt({ name: "ExampleTool", introduction: "Search project notes." }),
    `生成这个 GitHub 开源项目的封面图，比例2:1。
项目名称：ExampleTool
项目介绍：Search project notes.

这张图是这个项目在 GitHub 上的封面（仓库的 Social preview：在 GitHub 上分享仓库链接、出现在各种推荐卡片顶部时显示的那张横图），要让刷到它的开发者一眼认出这个项目、想点进来看。

1. 这是一张封面，不是宣传海报或信息图：画面围绕一个最核心的视觉展开，主次分明，留出呼吸的空间。
2. 项目名称是画面里唯一的文字，清晰、拼写正确。
3. 不要：罗列功能、数字统计、按钮、一排排图标、说明小字、GitHub 标志、「Open Source」字样。
4. 不要：机器人、AI 美女脸、发光粒子、霓虹渐变。
5. 画面要让人一眼看出这个项目是干什么的：表现它真正在做的事、它解决的那个问题被解决的那一刻；可以用产品本身的样子（界面或它产出的东西）的一个精炼特写，只取最能说明问题的那一处。
6. 不要：照项目名的字面意思画（名字叫 magpie 就画一只喜鹊）；不要大片风景当背景（山峦、云海、日出日落）；不要「一个人背对镜头眺望远方」这种空镜头。`
  );
});

test("先返回任务号的服务商：提交后轮询到完成再下载图片；按用户模型提交；密钥只带给生图接口", async () => {
  const { calls, fetch } = fakeFetch([
    () =>
      Response.json({
        code: 200,
        data: [{ status: "submitted", task_id: "task_1" }],
      }),
    () => Response.json({ data: { status: "processing", progress: 50 } }),
    () =>
      Response.json({
        data: {
          status: "completed",
          progress: 100,
          result: { images: [{ url: ["https://cdn.example.com/1.png"] }] },
        },
      }),
    () => new Response(png, { headers: { "content-type": "image/png" } }),
  ]);
  const generator = createImageGenerator(configuration, {
    fetch,
    pollIntervalMs: 1,
  });

  assert.deepEqual(await generator.generate("提示词"), png);
  const [submit, firstPoll, , download] = calls;
  assert.equal(submit?.url, "https://api.example.com/v1/images/generations");
  assert.equal(submit?.init?.method, "POST");
  assert.deepEqual(
    JSON.parse(String(submit?.init?.body)),
    {
      model: "test-image-model",
      prompt: "提示词",
      n: 1,
      size: "2:1",
    },
    "封面固定要 2:1，不让服务商默认出方图再裁"
  );
  assert.equal(firstPoll?.url, "https://api.example.com/v1/tasks/task_1");
  for (const call of [submit, firstPoll]) {
    assert.equal(
      new Headers(call?.init?.headers).get("authorization"),
      "Bearer image-key"
    );
  }
  assert.equal(download?.url, "https://cdn.example.com/1.png");
  assert.equal(
    new Headers(download?.init?.headers).get("authorization"),
    null,
    "密钥不能带给存图片的地方"
  );
});

test("额外参数：追加到请求里，可以改写 size（比如服务商只认像素写法），但顶替不了模型、提示词和张数", async () => {
  const { calls, fetch } = fakeFetch([
    () =>
      Response.json({
        data: [{ b64_json: Buffer.from(png).toString("base64") }],
      }),
  ]);
  const generator = createImageGenerator(
    {
      ...configuration,
      extraParameters: {
        resolution: "1k",
        quality: "high",
        size: "2048x1024",
        model: "别的模型",
        prompt: "别的提示词",
        n: 5,
      },
    },
    { fetch }
  );

  assert.deepEqual(await generator.generate("提示词"), png);
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
    model: "test-image-model",
    prompt: "提示词",
    n: 1,
    size: "2048x1024",
    resolution: "1k",
    quality: "high",
  });
});

test("直接返回图片的服务商：图片数据或图片地址都能用", async () => {
  const inline = createImageGenerator(configuration, {
    fetch: fakeFetch([
      () =>
        Response.json({
          data: [{ b64_json: Buffer.from(png).toString("base64") }],
        }),
    ]).fetch,
  });
  assert.deepEqual(await inline.generate("提示词"), png);

  const linked = createImageGenerator(configuration, {
    fetch: fakeFetch([
      () => Response.json({ data: [{ url: "https://cdn.example.com/2.png" }] }),
      () => new Response(png),
    ]).fetch,
  });
  assert.deepEqual(await linked.generate("提示词"), png);
});

test("出错时带上服务商原话，并分清值不值得重试：鉴权、余额不重试；限流、服务商故障、任务失败、超时、连不上可以重试", async () => {
  const fails = async (
    responses: Array<(call: Call) => Response | Promise<Response>>,
    message: RegExp,
    retryable: boolean,
    options: { timeoutMs?: number } = {}
  ) => {
    const generator = createImageGenerator(configuration, {
      fetch: fakeFetch(responses).fetch,
      pollIntervalMs: 1,
      ...options,
    });
    await assert.rejects(
      () => generator.generate("提示词"),
      (error) =>
        error instanceof ImageGenerationError &&
        message.test(error.message) &&
        error.retryable === retryable
    );
  };

  await fails(
    [
      () =>
        Response.json(
          { error: { message: "令牌无效，请检查 API Key" } },
          { status: 401 }
        ),
    ],
    /401.*令牌无效，请检查 API Key/u,
    false
  );
  await fails(
    [() => new Response("余额不足", { status: 402 })],
    /余额不足/u,
    false
  );
  await fails(
    [
      () =>
        Response.json({ error: { message: "请求太频繁" } }, { status: 429 }),
    ],
    /请求太频繁/u,
    true
  );
  await fails(
    [() => new Response("upstream overloaded", { status: 502 })],
    /upstream overloaded/u,
    true
  );
  await fails(
    [
      () => Response.json({ data: [{ task_id: "task_2" }] }),
      () =>
        Response.json({
          data: { status: "failed", error: { message: "内容不符合安全规范" } },
        }),
    ],
    /内容不符合安全规范/u,
    true
  );
  await fails(
    [
      () => Response.json({ data: [{ task_id: "task_3" }] }),
      ...Array.from(
        { length: 50 },
        () => () => Response.json({ data: { status: "processing" } })
      ),
    ],
    /还没生成完/u,
    true,
    { timeoutMs: 20 }
  );
  await fails(
    [
      () => {
        throw new TypeError("fetch failed");
      },
    ],
    /连不上生图接口/u,
    true
  );
  await fails(
    [
      () =>
        Response.json(
          { error: { message: "无效的密钥 image-key" } },
          { status: 401 }
        ),
    ],
    /无效的密钥 \*\*\*$/u,
    false
  );
  await fails(
    [
      () =>
        Response.json({ data: [{ url: "https://cdn.example.com/huge.png" }] }),
      () => new Response(new Uint8Array(10 * 1024 * 1024 + 1)),
    ],
    /超过 10MB/u,
    false
  );
  await fails(
    [() => Response.json({ data: [{ unexpected: true }] })],
    /看不懂.*unexpected/u,
    false
  );
});

test("轮询中途服务商偶尔出错或断一下，接着等结果，不让整张图失败（重新提交要再付一次钱）", async () => {
  const generator = createImageGenerator(configuration, {
    fetch: fakeFetch([
      () => Response.json({ data: [{ task_id: "task_4" }] }),
      () => new Response("bad gateway", { status: 502 }),
      () => {
        throw new TypeError("fetch failed");
      },
      () =>
        Response.json({
          data: {
            status: "completed",
            result: { images: [{ url: "https://cdn.example.com/4.png" }] },
          },
        }),
      () => new Response(png),
    ]).fetch,
    pollIntervalMs: 1,
  });
  assert.deepEqual(await generator.generate("提示词"), png);
});

test("提交请求最多等整张图的时限：当场出图的服务商不会被提前掐断，太慢时按这个时限停下、可以重试", async () => {
  const generator = createImageGenerator(configuration, {
    fetch: fakeFetch([
      (call) =>
        new Promise<Response>((_, reject) => {
          const signal = call.init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    ]).fetch,
    timeoutMs: 50,
  });
  const startedAt = Date.now();
  await assert.rejects(
    () => generator.generate("提示词"),
    (error) =>
      error instanceof ImageGenerationError &&
      /^生图接口 0 秒没有回应/u.test(error.message) &&
      error.retryable
  );
  assert.ok(
    Date.now() - startedAt < 1_000,
    "按设定的时限停下，不是固定等 60 秒"
  );
});

test("自己改的提示词模板：{项目名}、{项目介绍} 换成真正的名字和简介，出现几次换几次", () => {
  assert.equal(
    coverPrompt(
      { name: "ExampleTool", introduction: "Search project notes." },
      "给 {项目名} 画封面。\n介绍：{项目介绍}\n再强调一次：{项目名}"
    ),
    "给 ExampleTool 画封面。\n介绍：Search project notes.\n再强调一次：ExampleTool"
  );
  assert.equal(
    coverPrompt({ name: "ExampleTool", introduction: "Search project notes." }),
    coverPrompt(
      { name: "ExampleTool", introduction: "Search project notes." },
      defaultCoverPromptTemplate
    ),
    "不给模板就用默认的第 3 版"
  );
  assert.match(defaultCoverPromptTemplate, /\{项目名\}[\s\S]*\{项目介绍\}/u);
});
