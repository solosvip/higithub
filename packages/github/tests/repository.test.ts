import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GitHubRepositoryError,
  createGitHubRepositoryReader,
  normalizeGitHubRepositoryUrl,
} from "../index.ts";

test("常见仓库子路径会规范化为同一个仓库", () => {
  for (const input of [
    "https://github.com/openai/openai-node",
    "https://github.com/openai/openai-node/",
    "https://github.com/openai/openai-node.git?tab=readme-ov-file",
    "https://github.com/openai/openai-node/tree/master/examples",
    "https://github.com/openai/openai-node/blob/master/README.md#usage",
  ]) {
    assert.deepEqual(normalizeGitHubRepositoryUrl(input), {
      owner: "openai",
      name: "openai-node",
      canonicalUrl: "https://github.com/openai/openai-node",
    });
  }
});

test("非 GitHub 或非仓库链接被拒绝", () => {
  for (const input of [
    "https://example.com/openai/openai-node",
    "https://github.com/openai",
    "https://github.com/topics/typescript",
    "https://github.com/openai/%E0%A4%A",
    "hello",
  ]) {
    assert.throws(
      () => normalizeGitHubRepositoryUrl(input),
      (error) =>
        error instanceof GitHubRepositoryError && error.code === "invalid_url"
    );
  }
});

test("Stars 分页循环会明确失败而不是静默返回不完整列表", async () => {
  const reader = createGitHubRepositoryReader({
    fetch: async () =>
      new Response("[]", {
        headers: {
          link: '<https://api.github.com/user/starred?per_page=100&page=1>; rel="next"',
        },
      }),
  });
  await assert.rejects(
    () => reader.listStarred("token"),
    (error) =>
      error instanceof GitHubRepositoryError &&
      error.code === "invalid_response"
  );
});

test("读星标列表时带上每个项目在 GitHub 上的点星时间", async () => {
  const accepts: string[] = [];
  const reader = createGitHubRepositoryReader({
    fetch: async (_input, init) => {
      accepts.push(new Headers(init?.headers).get("accept") ?? "");
      return Response.json([
        {
          starred_at: "2024-12-03T10:15:00Z",
          repo: {
            id: 11,
            full_name: "public/eleven",
            html_url: "https://github.com/public/eleven",
            private: false,
          },
        },
        {
          starred_at: "2023-01-02T03:04:05Z",
          repo: {
            id: 12,
            full_name: "private/twelve",
            html_url: "https://github.com/private/twelve",
            private: true,
          },
        },
        // 万一 GitHub 回了不带时间的普通格式，仓库照认，点星时间记空
        {
          id: 13,
          full_name: "public/thirteen",
          html_url: "https://github.com/public/thirteen",
          private: false,
        },
        {
          starred_at: "不是时间",
          repo: {
            id: 14,
            full_name: "public/fourteen",
            html_url: "https://github.com/public/fourteen",
            private: false,
          },
        },
      ]);
    },
  });

  const result = await reader.listStarred("token");
  assert.deepEqual(accepts, ["application/vnd.github.star+json"]);
  assert.deepEqual(result.repositories, [
    {
      id: 11,
      fullName: "public/eleven",
      canonicalUrl: "https://github.com/public/eleven",
      starredAt: "2024-12-03T10:15:00.000Z",
    },
    {
      id: 13,
      fullName: "public/thirteen",
      canonicalUrl: "https://github.com/public/thirteen",
      starredAt: null,
    },
    {
      id: 14,
      fullName: "public/fourteen",
      canonicalUrl: "https://github.com/public/fourteen",
      starredAt: null,
    },
  ]);
  assert.equal(result.unavailableCount, 1);
});

test("读星标列表时顺带带回项目简况，认不出的许可证不当名字用", async () => {
  const reader = createGitHubRepositoryReader({
    fetch: async () =>
      Response.json([
        {
          starred_at: "2024-12-03T10:15:00Z",
          repo: {
            id: 21,
            full_name: "public/described",
            html_url: "https://github.com/public/described",
            private: false,
            description: "示例简介",
            language: "Rust",
            license: { spdx_id: "NOASSERTION" },
            stargazers_count: 5318,
            owner: { avatar_url: "https://avatars.example.test/u/1" },
          },
        },
      ]),
  });

  const [first] = (await reader.listStarred("token")).repositories;
  assert.deepEqual(first?.about, {
    description: "示例简介",
    language: "Rust",
    license: null,
    stars: 5318,
    avatarUrl: "https://avatars.example.test/u/1",
  });
});

test("仓库读取返回稳定快照并允许缺少 README", async () => {
  const requestedUrls: string[] = [];
  const reader = createGitHubRepositoryReader({
    fetch: async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/readme")) {
        return new Response("not found", { status: 404 });
      }
      return Response.json({
        id: 815_989_61,
        name: "openai-node",
        full_name: "openai/openai-node",
        html_url: "https://github.com/openai/openai-node",
        private: false,
        description: "Official JavaScript library for the OpenAI API",
        topics: ["openai", "typescript"],
        language: "TypeScript",
        license: { name: "Apache License 2.0", spdx_id: "Apache-2.0" },
        stargazers_count: 10_000,
        archived: false,
        updated_at: "2026-07-20T12:00:00Z",
        owner: {
          login: "openai",
          avatar_url: "https://avatars.githubusercontent.com/u/14957082?v=4",
        },
      });
    },
  });

  const snapshot = await reader.read(
    "https://github.com/openai/openai-node/tree/master",
    "github-token"
  );

  assert.deepEqual(snapshot, {
    id: 815_989_61,
    owner: "openai",
    name: "openai-node",
    fullName: "openai/openai-node",
    canonicalUrl: "https://github.com/openai/openai-node",
    ownerAvatarUrl: "https://avatars.githubusercontent.com/u/14957082?v=4",
    description: "Official JavaScript library for the OpenAI API",
    topics: ["openai", "typescript"],
    primaryLanguage: "TypeScript",
    license: { name: "Apache License 2.0", spdxId: "Apache-2.0" },
    stars: 10_000,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
    readmeIntroduction: null,
  });
  assert.equal(requestedUrls.length, 2);
});

test("鉴权、限流、不存在和网络错误保持可区分", async () => {
  const cases = [
    [401, "unauthorized"],
    [403, "rate_limited"],
    [404, "not_found"],
    [429, "rate_limited"],
  ] as const;

  for (const [status, code] of cases) {
    const reader = createGitHubRepositoryReader({
      fetch: async () => new Response("error", { status }),
    });
    await assert.rejects(
      () => reader.read("https://github.com/openai/openai-node", "token"),
      (error) => error instanceof GitHubRepositoryError && error.code === code
    );
  }

  const reader = createGitHubRepositoryReader({
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    () => reader.read("https://github.com/openai/openai-node", "token"),
    (error) =>
      error instanceof GitHubRepositoryError && error.code === "network"
  );
});

test("Stars 列表按分页读取并只返回公开仓库引用", async () => {
  const reader = createGitHubRepositoryReader({
    fetch: async (input) => {
      const url = new URL(String(input));
      const page = url.searchParams.get("page");
      if (page === "2") {
        return Response.json([
          {
            id: 3,
            full_name: "public/three",
            html_url: "https://github.com/public/three",
            private: false,
          },
        ]);
      }
      return new Response(
        JSON.stringify([
          {
            id: 1,
            full_name: "public/one",
            html_url: "https://github.com/public/one",
            private: false,
          },
          {
            id: 2,
            full_name: "private/two",
            html_url: "https://github.com/private/two",
            private: true,
          },
        ]),
        {
          headers: {
            "content-type": "application/json",
            link: '<https://api.github.com/user/starred?per_page=100&page=2>; rel="next"',
          },
        }
      );
    },
  });

  const result = await reader.listStarred("token");
  assert.deepEqual(
    result.repositories.map((item) => item.id),
    [1, 3]
  );
  assert.equal(result.unavailableCount, 1);
});

test("只问一个项目还点没点着星：204 是点着，404 是没点，登录失效照常报错", async () => {
  const asked: string[] = [];
  const reader = createGitHubRepositoryReader({
    fetch: async (input) => {
      const url = String(input);
      asked.push(url);
      if (url.endsWith("/still/starred"))
        return new Response(null, { status: 204 });
      if (url.endsWith("/no/longer"))
        return new Response(null, { status: 404 });
      return new Response(null, { status: 401 });
    },
  });
  assert.equal(
    await reader.isStarred({ owner: "still", name: "starred" }, "t"),
    true
  );
  assert.equal(
    await reader.isStarred({ owner: "no", name: "longer" }, "t"),
    false
  );
  await assert.rejects(
    () => reader.isStarred({ owner: "x", name: "y" }, "t"),
    (error) =>
      error instanceof GitHubRepositoryError && error.code === "unauthorized"
  );
  assert.equal(asked[0], "https://api.github.com/user/starred/still/starred");
});
