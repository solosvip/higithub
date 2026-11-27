import assert from "node:assert/strict";
import { test } from "node:test";

import { OrganizerError, createOpenAICompatibleOrganizer } from "../index.ts";

const repository = {
  id: 1,
  owner: "openai",
  name: "openai-node",
  fullName: "openai/openai-node",
  canonicalUrl: "https://github.com/openai/openai-node",
  description: "Official JavaScript library",
  topics: ["openai", "typescript"],
  primaryLanguage: "TypeScript",
  license: { name: "Apache License 2.0", spdxId: "Apache-2.0" },
  stars: 10,
  archived: false,
  updatedAt: "2026-07-20T12:00:00Z",
  readme: "# OpenAI Node",
};
const categories = [
  {
    id: "ai",
    name: "AI 与智能工具",
    parentId: null,
    path: "AI 与智能工具",
  },
  { id: "other", name: "其他", parentId: null, path: "其他" },
];

test("OpenAI 兼容接口返回通过验证的中文结构", async () => {
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(request.model, "test-model");
      assert.ok(request.response_format);
      const systemPrompt = JSON.stringify(request.messages);
      assert.match(systemPrompt, /usageTags 写 1 至 4 个/);
      assert.match(systemPrompt, /techTags 写 1 至 4 个/);
      assert.match(systemPrompt, /此刻唯一有效的人工分类树/);
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                oneLine: "用于调用 OpenAI API 的 TypeScript 官方工具包",
                detailedSummary:
                  "它为 Node.js 应用提供类型安全的 OpenAI API 调用能力。",
                capabilities: ["流式响应", "类型安全请求"],
                scenarios: ["构建 AI 应用", "接入结构化输出"],
                categoryId: "ai",
                usageTags: ["AI 开发", "API 客户端"],
                techTags: ["TypeScript", "Node.js"],
                newCategorySuggestion: null,
              }),
            },
          },
        ],
      });
    },
  });

  const result = await organizer.organize({ repository, categories });
  assert.equal(result.categoryId, "ai");
  assert.match(result.oneLine, /[\u3400-\u9fff]/u);
  assert.deepEqual(result.techTags, ["TypeScript", "Node.js"]);
});

test("非法分类和不可解析内容不会进入预览", async () => {
  for (const content of [
    "not json",
    JSON.stringify({
      oneLine: "中文用途",
      detailedSummary: "中文摘要",
      capabilities: ["能力"],
      scenarios: ["场景"],
      categoryId: "invented",
      usageTags: ["用途"],
      techTags: ["TypeScript"],
      newCategorySuggestion: null,
    }),
    JSON.stringify({
      oneLine: "中文用途",
      detailedSummary: "中文摘要",
      capabilities: ["English only"],
      scenarios: ["场景"],
      categoryId: "ai",
      usageTags: ["用途"],
      techTags: ["TypeScript"],
      newCategorySuggestion: null,
    }),
  ]) {
    const organizer = createOpenAICompatibleOrganizer({
      baseUrl: "https://ai.example.com/v1",
      apiKey: "secret",
      model: "test-model",
      retryBackoffMs: 0,
      fetch: async () => Response.json({ choices: [{ message: { content } }] }),
    });
    await assert.rejects(
      () => organizer.organize({ repository, categories }),
      (error) =>
        error instanceof OrganizerError && error.code === "invalid_response"
    );
  }
});

test("AI 鉴权、额度和网络故障保持可区分", async () => {
  for (const [status, code] of [
    [401, "unauthorized"],
    [429, "quota"],
  ] as const) {
    const organizer = createOpenAICompatibleOrganizer({
      baseUrl: "https://ai.example.com/v1",
      apiKey: "secret",
      model: "test-model",
      retryBackoffMs: 0,
      fetch: async () => new Response("error", { status }),
    });
    await assert.rejects(
      () => organizer.organize({ repository, categories }),
      (error) => error instanceof OrganizerError && error.code === code
    );
  }
});

test("超过四个标签或过长文案会被拒绝", async () => {
  const baseOrganization = {
    oneLine: "帮助使用者快速整理和查找开源项目",
    detailedSummary:
      "它把仓库信息整理成容易理解的中文收藏卡片，并保留真正影响选择的内容。以后只需按分类或关键词就能重新找到项目。",
    capabilities: ["整理仓库信息", "生成检索摘要"],
    scenarios: ["收藏陌生开源项目", "按用途重新查找工具"],
    categoryId: "ai",
    usageTags: ["项目收藏", "智能整理"],
    techTags: ["TypeScript", "Node.js"],
    newCategorySuggestion: null,
  };
  for (const organization of [
    { ...baseOrganization, usageTags: ["一", "二", "三", "四", "五"] },
    { ...baseOrganization, techTags: ["A", "B", "C", "D", "E"] },
    {
      ...baseOrganization,
      oneLine:
        "这是一段明显超过四十个字符而且没有必要写得这么冗长的一句话项目介绍必须被系统拒绝以免污染收藏卡片",
    },
  ]) {
    const organizer = createOpenAICompatibleOrganizer({
      baseUrl: "https://ai.example.com/v1",
      apiKey: "secret",
      model: "test-model",
      retryBackoffMs: 0,
      fetch: async () =>
        Response.json({
          choices: [{ message: { content: JSON.stringify(organization) } }],
        }),
    });
    await assert.rejects(
      () => organizer.organize({ repository, categories }),
      (error) =>
        error instanceof OrganizerError && error.code === "invalid_response"
    );
  }
});

test("仓库许可证不会混入技术标签", async () => {
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                oneLine: "帮助开发者更方便地调用人工智能接口",
                detailedSummary:
                  "它封装了常用接口并提供完整类型，让应用接入过程更直接。适合需要稳定调用服务并减少重复请求代码的项目。",
                capabilities: ["调用服务接口", "提供类型检查"],
                scenarios: ["开发智能应用", "维护服务端集成"],
                categoryId: "ai",
                usageTags: ["智能开发"],
                techTags: ["TypeScript", "Apache-2.0"],
                newCategorySuggestion: null,
              }),
            },
          },
        ],
      }),
  });
  const result = await organizer.organize({ repository, categories });
  assert.deepEqual(result.techTags, ["TypeScript"]);
});

const validOrganization = {
  oneLine: "用于调用 OpenAI API 的 TypeScript 官方工具包",
  detailedSummary: "它为 Node.js 应用提供类型安全的 OpenAI API 调用能力。",
  capabilities: ["流式响应", "类型安全请求"],
  scenarios: ["构建 AI 应用", "接入结构化输出"],
  categoryId: "ai",
  usageTags: ["AI 开发", "API 客户端"],
  techTags: ["TypeScript", "Node.js"],
  newCategorySuggestion: null,
};

test("服务商偶发抽风会自动重试，重试成功就算成功", async () => {
  let calls = 0;
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async () => {
      calls += 1;
      // 上游出错时 HTTP 仍是 200，内容却是半截的
      if (calls === 1) {
        return Response.json({ choices: [{ finish_reason: "error" }] });
      }
      return Response.json({
        choices: [{ message: { content: JSON.stringify(validOrganization) } }],
      });
    },
  });

  const result = await organizer.organize({ repository, categories });
  assert.equal(result.categoryId, "ai");
  assert.equal(calls, 2, "第一次失败后应该自己再试一次");
});

test("鉴权失败不重试，并且把服务商的原话带出来", async () => {
  let calls = 0;
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async () => {
      calls += 1;
      return Response.json(
        { error: { message: "This model is not available in your region." } },
        { status: 403 }
      );
    },
  });

  await assert.rejects(
    () => organizer.organize({ repository, categories }),
    (error) =>
      error instanceof OrganizerError &&
      error.code === "unauthorized" &&
      // 真实原因不能被「请检查配置」这类笼统措辞盖住
      error.message.includes("not available in your region")
  );
  assert.equal(calls, 1, "鉴权失败重试也是白等，不该重试");
});

test("重试用尽后报出的是具体哪条规则没满足", async () => {
  let calls = 0;
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async () => {
      calls += 1;
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                ...validOrganization,
                usageTags: [
                  "AI 开发",
                  "API 客户端",
                  "太长的标签太长的标签太长了",
                ],
              }),
            },
          },
        ],
      });
    },
  });

  await assert.rejects(
    () => organizer.organize({ repository, categories }),
    (error) =>
      error instanceof OrganizerError &&
      error.code === "invalid_response" &&
      error.message.includes("用途标签") &&
      error.message.includes("上限")
  );
  assert.equal(calls, 3, "偶发类失败应该试满三次");
});

test("超长 README 只把开头发给 AI，并注明后面已省略", async () => {
  const sentReadmes: string[] = [];
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      const request = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const user = request.messages.find((message) => message.role === "user");
      const payload = JSON.parse(user?.content ?? "{}") as {
        repository: { readme: string | null };
      };
      sentReadmes.push(payload.repository.readme ?? "");
      return Response.json({
        choices: [{ message: { content: JSON.stringify(validOrganization) } }],
      });
    },
  });
  const head = "# 项目开头：说明这是什么\n";
  const tail = "README 最末尾的更新日志";
  const longReadme = head + "安装细节。".repeat(30_000) + tail;

  await organizer.organize({
    repository: { ...repository, readme: longReadme },
    categories,
  });
  await organizer.organize({ repository, categories });

  const [trimmed, short] = sentReadmes;
  assert.ok(trimmed?.startsWith(head), "开头原样保留");
  assert.doesNotMatch(trimmed ?? "", /最末尾的更新日志/, "超长部分没有发出去");
  assert.match(trimmed ?? "", /README 太长，后面的内容已省略/);
  assert.equal(short, repository.readme, "短 README 一字不改");
});

test("README 上限正好两万字：两万字原样发，多一个字就截断，传进来的快照不被改动", async () => {
  const sentReadmes: string[] = [];
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      const request = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const user = request.messages.find((message) => message.role === "user");
      const payload = JSON.parse(user?.content ?? "{}") as {
        repository: { readme: string | null };
      };
      sentReadmes.push(payload.repository.readme ?? "");
      return Response.json({
        choices: [{ message: { content: JSON.stringify(validOrganization) } }],
      });
    },
  });
  // 需求定的上限
  const limit = 20_000;
  const exact = "字".repeat(limit);
  const oneOver = { ...repository, readme: exact + "Ω" };

  await organizer.organize({
    repository: { ...repository, readme: exact },
    categories,
  });
  await organizer.organize({ repository: oneOver, categories });

  const [atLimit, overLimit] = sentReadmes;
  assert.equal(atLimit, exact, "正好两万字一字不改");
  assert.ok(overLimit?.startsWith(exact), "前两万字原样保留");
  assert.ok(!overLimit?.includes("Ω"), "第两万零一个字没有发出去");
  assert.match(overLimit ?? "", /后面的内容已省略/);
  assert.equal(oneOver.readme, exact + "Ω", "传进来的仓库快照没有被改动");
});

test("分类说明交给 AI：每个分类带上用户写的说明，规则里写明按说明判断、写了「一律」的优先于按领域分", async () => {
  const sent: {
    request?: { messages: Array<{ role: string; content: string }> };
  } = {};
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      sent.request = JSON.parse(String(init?.body));
      return Response.json({
        choices: [{ message: { content: JSON.stringify(validOrganization) } }],
      });
    },
  });
  await organizer.organize({
    repository,
    categories: [
      ...categories,
      {
        id: "skills",
        name: "SKILL",
        parentId: null,
        path: "SKILL",
        note: "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。",
      },
    ],
  });
  const system = sent.request?.messages.find(
    (message) => message.role === "system"
  );
  assert.match(system?.content ?? "", /按说明判断/u);
  assert.match(system?.content ?? "", /「一律」/u);
  const user = sent.request?.messages.find(
    (message) => message.role === "user"
  );
  const input = JSON.parse(user?.content ?? "{}") as {
    categories: Array<{ id: string; note?: string }>;
  };
  assert.equal(
    input.categories.find((category) => category.id === "skills")?.note,
    "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。"
  );
});
