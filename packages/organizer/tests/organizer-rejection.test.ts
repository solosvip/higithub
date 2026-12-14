// AI 写出来了但不合要求时怎么办：哪些能将就着收、重试时怎么告诉它
import assert from "node:assert/strict";
import { test } from "node:test";

import { createOpenAICompatibleOrganizer } from "../index.ts";
import { categories, repository, tags, validOrganization } from "./fixtures.ts";

/** 假的 AI 服务：依次给出准备好的回答，记下每次收到的对话 */
function scriptedOrganizer(answers: Array<Record<string, unknown>>) {
  const conversations: Array<Array<{ role: string; content: string }>> = [];
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      conversations.push(JSON.parse(String(init?.body)).messages);
      const answer =
        answers[Math.min(conversations.length, answers.length) - 1];
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({ ...validOrganization, ...answer }),
            },
          },
        ],
      });
    },
  });
  return { organizer, conversations };
}

test("有一个标签超长：只丢掉那一个，简介、分类和别的标签照收，不再多调一次 AI", async () => {
  const { organizer, conversations } = scriptedOrganizer([
    {
      usageTags: ["浏览器", "在命令行窗口里直接上网看网页"],
      techTags: ["Rust", "Kitty Graphics Protocol", "Chromium"],
    },
  ]);

  const result = await organizer.organize({ repository, categories, tags });

  assert.deepEqual(result.usageTags, ["浏览器"]);
  assert.deepEqual(result.techTags, ["Rust", "Chromium"]);
  assert.equal(result.oneLine, validOrganization.oneLine);
  assert.equal(result.categoryId, "ai");
  assert.equal(conversations.length, 1);
});

test("内容不合格、自动重试时，把上次哪里不合格告诉 AI，不再原样重发", async () => {
  const { organizer, conversations } = scriptedOrganizer([
    { oneLine: "太短了" },
    {},
  ]);

  const result = await organizer.organize({ repository, categories, tags });

  assert.equal(result.oneLine, validOrganization.oneLine);
  assert.equal(conversations.length, 2);
  const [first = [], second = []] = conversations;
  assert.deepEqual(second.slice(0, first.length), first, "原来的要求一句不少");
  const added = second.slice(first.length);
  assert.equal(added.length, 1);
  assert.equal(added[0]?.role, "user");
  assert.match(added[0]?.content ?? "", /一句话说明只有 3 个字/u);
});

test("服务商没给出内容时的重试，没有不合格的地方可说，照原样发", async () => {
  const bodies: string[] = [];
  const organizer = createOpenAICompatibleOrganizer({
    baseUrl: "https://ai.example.com/v1",
    apiKey: "secret",
    model: "test-model",
    retryBackoffMs: 0,
    fetch: async (_input, init) => {
      bodies.push(String(init?.body));
      return Response.json({
        choices: [
          bodies.length === 1
            ? { finish_reason: "error", message: { content: "" } }
            : { message: { content: JSON.stringify(validOrganization) } },
        ],
      });
    },
  });

  await organizer.organize({ repository, categories, tags });

  assert.equal(bodies.length, 2);
  assert.equal(bodies[1], bodies[0]);
});
