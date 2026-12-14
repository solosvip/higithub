// 「怎么用上」「别人会怎么叫它」、从标签表里挑用途标签、只重挑标签
import assert from "node:assert/strict";
import { test } from "node:test";

import { createOpenAICompatibleOrganizer } from "../index.ts";
import { categories, repository, tags, validOrganization } from "./fixtures.ts";

interface Sent {
  messages: Array<{ role: string; content: string }>;
  response_format: {
    json_schema: { schema: { properties: Record<string, any> } };
  };
}

/** 假的 AI 服务：依次给出准备好的回答，记下每次收到的请求 */
function scripted(answers: unknown[]) {
  const sent: Sent[] = [];
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      sent.push(JSON.parse(String(init?.body)));
      const answer = answers[Math.min(sent.length, answers.length) - 1];
      return Response.json({
        choices: [{ message: { content: JSON.stringify(answer) } }],
      });
    },
  });
  return { organizer, sent };
}

const rejected = (sent: Sent[]) => sent[1]?.messages.at(-1)?.content ?? "";

test("标签表和每个标签的说明交给 AI；要它返回的结构里，用途标签只能是表里的名字、最多 4 个", async () => {
  const { organizer, sent } = scripted([validOrganization]);
  const result = await organizer.organize({ repository, categories, tags });
  const input = JSON.parse(sent[0]?.messages[1]?.content ?? "{}");
  assert.deepEqual(input.tags, tags);
  const schema = sent[0]?.response_format.json_schema.schema.properties ?? {};
  assert.deepEqual(
    schema.usageTags.items.enum,
    tags.map((tag) => tag.name)
  );
  assert.equal(schema.usageTags.maxItems, 4);
  assert.equal(schema.techTags.maxItems, 4);
  assert.deepEqual(result.usage, validOrganization.usage);
  assert.deepEqual(result.aliases, validOrganization.aliases);
});

test("表里没有贴切的：用途标签可以空着，另提建议标签；两样都没有才打回去重写", async () => {
  const { organizer } = scripted([
    { ...validOrganization, usageTags: [], suggestedTags: ["网页存档"] },
  ]);
  const result = await organizer.organize({ repository, categories, tags });
  assert.deepEqual(result.usageTags, []);
  assert.deepEqual(result.suggestedTags, ["网页存档"]);

  const empty = scripted([
    { ...validOrganization, usageTags: [], suggestedTags: [] },
    validOrganization,
  ]);
  await empty.organizer.organize({ repository, categories, tags });
  assert.match(rejected(empty.sent), /用途标签一个都没挑/u);
});

test("叫法里太长的、就是仓库名的丢掉；一个都不剩或没写形态才打回去重写", async () => {
  const { organizer } = scripted([
    {
      ...validOrganization,
      aliases: ["调接口的库", "OpenAI-Node", "很长".repeat(11), "调接口的库"],
    },
  ]);
  const result = await organizer.organize({ repository, categories, tags });
  assert.deepEqual(result.aliases, ["调接口的库"]);

  for (const [answer, reason] of [
    [{ ...validOrganization, aliases: ["openai-node"] }, /别人会怎么叫它/u],
    [
      {
        ...validOrganization,
        usage: { forms: ["软件"], selfHost: false, needsKey: false },
      },
      /没写是什么形态/u,
    ],
    [{ ...validOrganization, usage: { forms: ["命令行"] } }, /要不要自己部署/u],
  ] as const) {
    const { organizer: strict, sent } = scripted([answer, validOrganization]);
    await strict.organize({ repository, categories, tags });
    assert.equal(sent.length, 2);
    assert.match(rejected(sent), reason);
  }
});

test("只重挑标签：发整理好的文字和标签表，不发 README，只要回标签", async () => {
  const { organizer, sent } = scripted([
    { usageTags: ["API 客户端"], suggestedTags: [] },
  ]);
  const result = await organizer.pickTags({
    repository,
    organization: validOrganization,
    tags,
  });
  assert.deepEqual(result, { usageTags: ["API 客户端"], suggestedTags: [] });
  const input = JSON.parse(sent[0]?.messages[1]?.content ?? "{}");
  assert.equal(input.organization.oneLine, validOrganization.oneLine);
  assert.deepEqual(input.tags, tags);
  assert.equal("readme" in input.repository, false);
  assert.deepEqual(
    Object.keys(sent[0]?.response_format.json_schema.schema.properties ?? {}),
    ["usageTags", "suggestedTags"]
  );
});
