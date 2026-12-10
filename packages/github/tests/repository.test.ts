import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GitHubRepositoryError,
  createGitHubRepositoryReader,
  minRepositoryImageBytes,
  normalizeGitHubRepositoryUrl,
  repositoryImagePaths,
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

test("取 GitHub 渲染好的 README：相对地址补成仓库里的绝对地址，链接新窗口打开，只留安全的标签和属性", async () => {
  const requests: Array<{ url: string; headers: Headers }> = [];
  const reader = createGitHubRepositoryReader({
    fetch: async (input, init) => {
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
      });
      // 仿 GitHub 现在的输出：标题编号在旁边那个锚点上，锚点里是一个小图标
      return new Response(
        `<article class="markdown-body entry-content container-lg" itemprop="text">
<div class="markdown-heading"><h2 class="heading-element">Install</h2><a id="user-content-install" class="anchor" aria-label="Permalink: Install" href="#install"><svg class="octicon octicon-link" viewBox="0 0 16 16"><path d="M7.775 3.275"></path></svg></a></div>
<p align="center"><a href="#install">跳到安装</a> <a href="docs/guide.md">指南</a> <a href="/LICENSE">许可</a> <a href="https://example.com/?a=1&amp;b=2" target="_self">官网</a></p>
<p><img src="docs/shot.png" alt="截图"> <img src="https://camo.githubusercontent.com/abc" alt="徽章"> <img src="./logo.svg" onerror="alert(1)"> <img src="//cdn.example.com/a.png"></p>
<pre><code>const one = 1; if (a < b) {}</code></pre>
<video src="https://github.com/user-attachments/assets/abc" controls="controls" muted="muted" autoplay class="d-block" style="max-height:640px"></video>
<video><source src="demo.mp4" type="video/mp4"><source src="javascript:alert(8)"></video>
<p><a href="javascript:alert(1)">坏链接一</a> <a href="${"\u0001"}javascript:alert(2)">坏链接二</a> <a href="jav${"\t"}ascript:alert(3)">坏链接三</a> <img/onerror=alert(4) src="x.png"> <a href="x" onclick='alert(5)' style="color:red">样式</a></p>
<scr<script>ipt>alert(6)</script><style>body{display:none}</style><iframe src="https://evil.example"></iframe><table><tr><td colspan="2" onmouseover="alert(7)">格</td></tr></table>
</article>`,
        { status: 200, headers: { "content-type": "text/html" } }
      );
    },
  });

  const html = await reader.readRenderedReadme(
    { owner: "acme", name: "tool" },
    "token-1"
  );

  assert.ok(html);
  assert.equal(
    requests[0]?.url,
    "https://api.github.com/repos/acme/tool/readme"
  );
  assert.equal(
    requests[0]?.headers.get("accept"),
    "application/vnd.github.html+json"
  );
  assert.equal(requests[0]?.headers.get("authorization"), "Bearer token-1");

  assert.match(
    html,
    /<img src="https:\/\/raw\.githubusercontent\.com\/acme\/tool\/HEAD\/docs\/shot\.png" alt="截图">/u
  );
  assert.match(
    html,
    /src="https:\/\/raw\.githubusercontent\.com\/acme\/tool\/HEAD\/logo\.svg"/u
  );
  assert.match(html, /src="https:\/\/cdn\.example\.com\/a\.png"/u);
  assert.match(
    html,
    /<img src="https:\/\/camo\.githubusercontent\.com\/abc" alt="徽章">/u,
    "外部图片原样保留"
  );
  assert.match(
    html,
    /<a href="https:\/\/github\.com\/acme\/tool\/blob\/HEAD\/docs\/guide\.md" target="_blank" rel="noopener noreferrer">/u
  );
  assert.match(
    html,
    /<a href="https:\/\/github\.com\/acme\/tool\/blob\/HEAD\/LICENSE" target="_blank"/u,
    "以 / 开头的是仓库根目录"
  );
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">官网/u
  );
  assert.match(
    html,
    /<a href="#user-content-install">跳到安装<\/a>/u,
    "页内跳转不开新窗口"
  );
  assert.match(
    html,
    /<a id="user-content-install" aria-label="Permalink: Install" href="#user-content-install"><\/a>/u,
    "标题的锚点留着（里面的小图标去掉），页内跳转才有落点"
  );
  assert.match(html, /<p align="center">/u);
  assert.match(html, /<td colspan="2">格<\/td>/u);
  assert.match(
    html,
    /const one = 1; if \(a &lt; b\) \{\}/u,
    "代码正文一字不动"
  );
  assert.match(
    html,
    /<video src="https:\/\/github\.com\/user-attachments\/assets\/abc" muted controls preload="metadata"><\/video>/u,
    "视频留着，一律带播放控件、不自动播放"
  );
  assert.match(
    html,
    /<video controls preload="metadata"><source src="https:\/\/raw\.githubusercontent\.com\/acme\/tool\/HEAD\/demo\.mp4" type="video\/mp4"><source><\/video>/u,
    "视频的相对地址也补成仓库里的文件，坏地址拿掉"
  );
  assert.doesNotMatch(html, /autoplay/u);
  for (const label of ["坏链接一", "坏链接二", "坏链接三"]) {
    assert.match(
      html,
      new RegExp(`<a>${label}</a>`, "u"),
      `${label}的地址被拿掉`
    );
  }
  assert.doesNotMatch(
    html,
    /<script|<style|<iframe|<svg|onerror|onclick|onmouseover|style=|javascript:|class=/iu
  );
});

test("没有 README 时返回空；GitHub 出错时报出可区分的原因", async () => {
  const address = { owner: "acme", name: "tool" };
  const missing = createGitHubRepositoryReader({
    fetch: async () => new Response("", { status: 404 }),
  });
  assert.equal(await missing.readRenderedReadme(address, "token"), null);

  const limited = createGitHubRepositoryReader({
    fetch: async () => new Response("", { status: 403 }),
  });
  await assert.rejects(
    () => limited.readRenderedReadme(address, "token"),
    (error) =>
      error instanceof GitHubRepositoryError && error.code === "rate_limited"
  );

  const offline = createGitHubRepositoryReader({
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    () => offline.readRenderedReadme(address, "token"),
    (error) =>
      error instanceof GitHubRepositoryError && error.code === "network"
  );
});

test("项目自带封面：设置了社交预览图的下载原图，没设置的返回空；授权只带给 GitHub 接口，下载图片时不带", async () => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const image = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const reader = createGitHubRepositoryReader({
    fetch: async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url === "https://api.github.com/graphql") {
        const { variables } = JSON.parse(String(init?.body)) as {
          variables: { owner: string; name: string };
        };
        return Response.json({
          data: {
            repository:
              variables.name === "custom"
                ? {
                    usesCustomOpenGraphImage: true,
                    openGraphImageUrl:
                      "https://repository-images.githubusercontent.com/1/cover",
                  }
                : {
                    usesCustomOpenGraphImage: false,
                    openGraphImageUrl:
                      "https://opengraph.githubassets.com/x/acme/plain",
                  },
          },
        });
      }
      if (url === "https://repository-images.githubusercontent.com/1/cover") {
        return new Response(image, {
          headers: { "content-type": "image/png" },
        });
      }
      return new Response("", { status: 404 });
    },
  });

  const custom = await reader.readProjectCover(
    { owner: "acme", name: "custom" },
    "token-1"
  );
  assert.deepEqual(custom, image);
  const [query, download] = requests;
  assert.equal(query?.init?.method, "POST");
  assert.equal(
    new Headers(query?.init?.headers).get("authorization"),
    "Bearer token-1"
  );
  assert.deepEqual(JSON.parse(String(query?.init?.body)).variables, {
    owner: "acme",
    name: "custom",
  });
  assert.equal(
    new Headers(download?.init?.headers).get("authorization"),
    null,
    "GitHub 授权不能带给存图片的地方"
  );

  requests.length = 0;
  assert.equal(
    await reader.readProjectCover({ owner: "acme", name: "plain" }, "token-1"),
    null,
    "GitHub 自动生成的那张不算项目自带封面"
  );
  assert.equal(requests.length, 1, "没有自带封面就不去下载");
});

test("项目自带封面出错时报出可区分的原因：授权失效、仓库不存在、下载失败、图片太大、地址不安全、连不上", async () => {
  const address = { owner: "acme", name: "tool" };
  const withCover = (
    imageUrl: string,
    respond: () => Response | Promise<Response>
  ) =>
    createGitHubRepositoryReader({
      fetch: async (input) =>
        String(input) === "https://api.github.com/graphql"
          ? Response.json({
              data: {
                repository: {
                  usesCustomOpenGraphImage: true,
                  openGraphImageUrl: imageUrl,
                },
              },
            })
          : respond(),
    });
  const rejectsWith = (
    reader: ReturnType<typeof createGitHubRepositoryReader>,
    code: string,
    message?: RegExp
  ) =>
    assert.rejects(
      () => reader.readProjectCover(address, "token"),
      (error) =>
        error instanceof GitHubRepositoryError &&
        error.code === code &&
        (!message || message.test(error.message))
    );

  await rejectsWith(
    createGitHubRepositoryReader({
      fetch: async () => new Response("", { status: 401 }),
    }),
    "unauthorized"
  );
  await rejectsWith(
    createGitHubRepositoryReader({
      fetch: async () =>
        Response.json({
          data: { repository: null },
          errors: [{ type: "NOT_FOUND", message: "Could not resolve" }],
        }),
    }),
    "not_found"
  );
  await rejectsWith(
    withCover(
      "https://repository-images.githubusercontent.com/1/gone",
      () => new Response("", { status: 404 })
    ),
    "network",
    /封面/u
  );
  await rejectsWith(
    withCover(
      "https://repository-images.githubusercontent.com/1/huge",
      () => new Response(new Uint8Array(10 * 1024 * 1024 + 1))
    ),
    "invalid_response",
    /10MB/u
  );
  await rejectsWith(
    createGitHubRepositoryReader({
      fetch: async () => new Response("<html>维护中</html>"),
    }),
    "invalid_response",
    /封面信息/u
  );
  await rejectsWith(
    withCover(
      "https://repository-images.githubusercontent.com/1/cut",
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]));
              controller.error(new Error("连接被重置"));
            },
          })
        )
    ),
    "network",
    /项目封面下载时断开/u
  );
  await rejectsWith(
    withCover("http://example.com/cover.png", () => new Response("")),
    "invalid_response",
    /封面/u
  );
  await rejectsWith(
    createGitHubRepositoryReader({
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    }),
    "network"
  );
});

test("README 简介：标题下面、第一个小标题之前的正文，原话照搬；去掉图片、徽章、语言切换和代码，链接只留文字", async () => {
  const introductionOf = async (readme: string | null) => {
    const reader = createGitHubRepositoryReader({
      fetch: async (input) =>
        String(input).endsWith("/readme")
          ? readme === null
            ? new Response("", { status: 404 })
            : new Response(readme)
          : Response.json({
              id: 1,
              name: "tool",
              full_name: "acme/tool",
              html_url: "https://github.com/acme/tool",
              private: false,
              description: null,
              topics: [],
              language: null,
              license: null,
              stargazers_count: 1,
              archived: false,
              updated_at: "2026-07-20T12:00:00Z",
              owner: { login: "acme" },
            }),
    });
    return (await reader.read("https://github.com/acme/tool", "token"))
      .readmeIntroduction;
  };

  assert.equal(
    await introductionOf(`# iPhone Use

**中文** · [English](README.en.md)

![iPhone Use 在 Codex 中操作真实 iPhone 并实时展示手机屏幕](assets/iphone-use-demo.png)

让 Codex、WorkBuddy 或豆包工作通过 USB 操作你的真实 iPhone。用自然语言描述任务，
助手就能打开 App、读取页面、点击、滚动、输入文字、整理列表。

iPhone Use 使用 [WebDriverAgent](https://github.com/appium/WebDriverAgent)（WDA）与 iPhone 通信，包含本地 MCP 服务。

设置 \`IPHONE_USE_ANALYTICS=0\` 可关闭。详见 [埋点与分析说明](ANALYTICS.md)。

**使用前，需要先在你自己的 iPhone 上安装、签名并启动 WDA Runner。** WDA 是运行在手机上的执行服务。

\`\`\`text
这段是代码，不算简介
\`\`\`

## 最近更新

- 这里已经不是简介了
`),
    [
      "让 Codex、WorkBuddy 或豆包工作通过 USB 操作你的真实 iPhone。用自然语言描述任务，助手就能打开 App、读取页面、点击、滚动、输入文字、整理列表。",
      "iPhone Use 使用 WebDriverAgent（WDA）与 iPhone 通信，包含本地 MCP 服务。",
      "设置 IPHONE_USE_ANALYTICS=0 可关闭。详见 埋点与分析说明。",
      "使用前，需要先在你自己的 iPhone 上安装、签名并启动 WDA Runner。 WDA 是运行在手机上的执行服务。",
    ].join("\n\n")
  );

  assert.equal(
    await introductionOf(`<p align="right"><b>macOS</b> · <a href="https://github.com/tw93/Mole/tree/windows">Windows</a></p>

<div align="center">
  <h1>Mole</h1>
  <p><b>Deep clean, uninstall apps, optimize, analyze disk, and monitor your Mac. Free open-source CLI, plus a native Mac app.</b></p>
  <p>English · <a href="README_CN.md">中文</a> · <a href="README_TW.md">繁體</a> · <a href="README_JA.md">日本語</a></p>
  <a href="https://github.com/tw93/mole/stargazers"><img src="https://img.shields.io/github/stars/tw93/mole" alt="Stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL" alt="License"></a>
</div>

<p align="center"><img src="https://cdn.tw93.fun/pic/mole.png" width="1000" /></p>

## Features
`),
    "Deep clean, uninstall apps, optimize, analyze disk, and monitor your Mac. Free open-source CLI, plus a native Mac app.",
    "写成 HTML 的 README 也一样：标题、平台切换、语言切换、徽章和图片都不算"
  );

  assert.equal(
    await introductionOf(`<div align="center">

<a href="https://usemagpie.ai"><img src="site/icon-256.png" width="112" alt="magpie"></a>

# magpie

### Every agent's model. One place.

**Claude Code on Kimi. Codex on DeepSeek.**<br>
Switch any of them from the menu bar. One local gateway serves them all,<br>
and when a quota runs out, it quietly moves on to the next account.

<sub>Sponsors</sub><br>
<a href="https://usemagpie.ai/go/a"><picture><img src="site/sponsor-a.svg" height="36" alt="A"></picture></a>

**[Download](https://usemagpie.ai)** &nbsp;·&nbsp; **[Docs](https://usemagpie.ai/docs)** &nbsp;·&nbsp; **English** · [简体中文](README.zh-CN.md)

</div>

## Features
`),
    [
      "Every agent's model. One place.",
      "Claude Code on Kimi. Codex on DeepSeek. Switch any of them from the menu bar. One local gateway serves them all, and when a quota runs out, it quietly moves on to the next account.",
    ].join("\n\n"),
    "标题下面、正文之前的小标题算副标题；句子中间的强制换行接回去；只写着 Sponsors 的那行不算"
  );

  assert.equal(
    await introductionOf(`<div align="center">

# Awesome Zhuiju Free

### 免费无广告的追剧资源指南

<p>
  <strong>收录范围</strong><br>
  在线影视 · 影视APP · 网盘搜索
</p>

<p><sub>━━━━━━━━━━━━━━━━━━━━</sub></p>

<p>
  <strong>项目亮点</strong><br>
  人工精选，免费无广告资源
</p>
</div>

## 为什么选这份指南
`),
    [
      "免费无广告的追剧资源指南",
      "收录范围在线影视 · 影视APP · 网盘搜索",
      "项目亮点人工精选，免费无广告资源",
    ].join("\n\n"),
    "没有标点的短副标题也算；一整行装饰线不算"
  );
  assert.equal(
    await introductionOf("# Tool\n\n## Installation\n\nnpm install tool\n"),
    null,
    "标题下面直接是「安装」这种栏目名，就是没有简介"
  );

  const paragraph = "这是一段很长的介绍文字，没有小标题。".repeat(20);
  const long = await introductionOf(
    `# Tool\n\n${[paragraph, paragraph, paragraph, paragraph].join("\n\n")}`
  );
  assert.ok(long && long.length <= 1_000, "整篇都没有小标题时，最多约一千字");
  assert.equal(long, [paragraph, paragraph].join("\n\n"), "按整段截，不截半句");

  assert.equal(
    await introductionOf(
      "# Tool\n\n[![CI](https://x/badge.svg)](https://x)\n\n## Usage\n\nrun it"
    ),
    null,
    "只有标题和徽章，就是没有简介"
  );
  assert.equal(await introductionOf(null), null, "没有 README");
});

test("README 第一张图：跳过徽章、svg 图标和标得很小的图，相对地址补成仓库里的地址；下载图片时不带授权", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const reader = createGitHubRepositoryReader({
    fetch: async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url === "https://api.github.com/repos/acme/tool/readme") {
        return new Response(`# Tool

[![Stars](https://img.shields.io/github/stars/acme/tool)](https://github.com/acme/tool)
<img src="logo.svg" width="600">
<img width="24" src="docs/icon.png">
![内网示例](https://192.168.1.10/secret.png)
![本机](https://localhost/a.png)
![局域网名字](https://nas.local/a.png)

\`\`\`md
![代码里的图不算](docs/in-code.png)
\`\`\`

![截图](docs/shot.png)

![第二张](https://cdn.example.com/second.png)
`);
      }
      if (
        url === "https://raw.githubusercontent.com/acme/tool/HEAD/docs/shot.png"
      ) {
        return new Response(png, { headers: { "content-type": "image/png" } });
      }
      return new Response("", { status: 404 });
    },
  });

  assert.deepEqual(
    await reader.readReadmeImage({ owner: "acme", name: "tool" }, "token-1"),
    png
  );
  const readme = requests[0];
  assert.equal(
    new Headers(readme?.init?.headers).get("authorization"),
    "Bearer token-1"
  );
  const downloads = requests.slice(1);
  assert.deepEqual(
    downloads.map((request) => request.url),
    ["https://raw.githubusercontent.com/acme/tool/HEAD/docs/shot.png"],
    "徽章、svg、小图标、代码里的图、内网地址都没去下载"
  );
  assert.equal(
    new Headers(downloads[0]?.init?.headers).get("authorization"),
    null
  );
});

test("README 第一张图：下载下来不是图片就试下一张，最多试 3 张；没有图、没有 README 返回空；都下载不下来报下载失败", async () => {
  const jpeg = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70]);
  const downloaded: string[] = [];
  const readerFor = (
    readme: string | null,
    images: Record<string, () => Response>
  ) =>
    createGitHubRepositoryReader({
      fetch: async (input) => {
        const url = String(input);
        if (!url.endsWith("/readme")) downloaded.push(url);
        if (url.endsWith("/readme")) {
          return readme === null
            ? new Response("", { status: 404 })
            : new Response(readme);
        }
        const respond = images[url];
        return respond ? respond() : new Response("", { status: 404 });
      },
    });
  const address = { owner: "acme", name: "tool" };

  assert.deepEqual(
    await readerFor(
      '<p><img src="https://github.com/acme/tool/blob/main/a.png"></p>\n\n![b](https://cdn.example.com/b.jpg)',
      {
        "https://raw.githubusercontent.com/acme/tool/main/a.png": () =>
          new Response("<html>不是图片</html>", {
            headers: { "content-type": "text/html" },
          }),
        "https://cdn.example.com/b.jpg": () => new Response(jpeg),
      }
    ).readReadmeImage(address, "token"),
    jpeg,
    "第一张其实是网页，换下一张"
  );
  assert.equal(
    downloaded[0],
    "https://raw.githubusercontent.com/acme/tool/main/a.png",
    "GitHub 上的文件页地址换成原图地址再下载"
  );
  assert.deepEqual(
    await readerFor(
      "![a](https://cdn.example.com/a.png) ![b](https://cdn.example.com/b.jpg)",
      {
        "https://cdn.example.com/a.png": () =>
          new Response(new TextEncoder().encode("其实是一段文字")),
        "https://cdn.example.com/b.jpg": () => new Response(jpeg),
      }
    ).readReadmeImage(address, "token"),
    jpeg,
    "没写类型、内容其实不是图片的，看文件开头认出来，跳过"
  );

  assert.equal(
    await readerFor("# Tool\n\n只有文字，没有图。", {}).readReadmeImage(
      address,
      "token"
    ),
    null
  );
  assert.equal(
    await readerFor(null, {}).readReadmeImage(address, "token"),
    null
  );

  await assert.rejects(
    () =>
      readerFor("![a](https://cdn.example.com/a.png)", {
        "https://cdn.example.com/a.png": () =>
          new Response("", { status: 503 }),
      }).readReadmeImage(address, "token"),
    (error) =>
      error instanceof GitHubRepositoryError &&
      error.code === "network" &&
      /README 图片/u.test(error.message)
  );
});

test("README 第一张图：宽度写成百分比的大图不算小图标；图片地址跳转到内网的不跟；坏链接（404）当没有，不算失败", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9]);
  const requested: string[] = [];
  const readerFor = (readme: string, images: Record<string, () => Response>) =>
    createGitHubRepositoryReader({
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith("/readme")) return new Response(readme);
        requested.push(url);
        const respond = images[url];
        return respond ? respond() : new Response("", { status: 404 });
      },
    });
  const address = { owner: "acme", name: "tool" };

  assert.deepEqual(
    await readerFor('<p align="center"><img src="hero.png" width="80%"></p>', {
      "https://raw.githubusercontent.com/acme/tool/HEAD/hero.png": () =>
        new Response(png),
    }).readReadmeImage(address, "token"),
    png
  );

  requested.length = 0;
  assert.deepEqual(
    await readerFor(
      "![a](https://cdn.example.com/a.png) ![b](https://cdn.example.com/b.png)",
      {
        "https://cdn.example.com/a.png": () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://192.168.1.10/secret.png" },
          }),
        "https://cdn.example.com/b.png": () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://images.example.org/b.png" },
          }),
        "https://images.example.org/b.png": () => new Response(png),
      }
    ).readReadmeImage(address, "token"),
    png,
    "跳到内网的那张跳过，跳到外网的照常跟过去"
  );
  assert.ok(
    !requested.some((url) => url.includes("192.168.")),
    "内网地址一次都没去访问"
  );

  assert.equal(
    await readerFor(
      "![死链](https://cdn.example.com/gone.png)",
      {}
    ).readReadmeImage(address, "token"),
    null,
    "图片早就删了（404），当作 README 里没有图"
  );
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

// 下面几组文件列表取自真实公开仓库的 GitHub 文件列表（路径和字节数照抄，只截了一部分），
// 用来钉住「仓库里第一张图」挑哪张、不挑哪张。
const files = (list: Array<[string, number]>) =>
  list.map(([path, size]) => ({ path, size }));

test("仓库里第一张图：README 里没有图时，截图文件夹里的截图被选中，logo 跳过", () => {
  // karakeep：screenshots 文件夹里一张首页截图，旁边两个 logo
  assert.deepEqual(
    repositoryImagePaths(
      files([
        ["screenshots/logo-white.png", 8040],
        ["screenshots/logo.png", 9745],
        ["screenshots/homepage.png", 4456943],
        ["apps/landing/public/app-store-badge.png", 16782],
        ["apps/landing/public/chrome-extension-badge.png", 10100],
      ])
    ),
    ["screenshots/homepage.png"],
    "徽章（应用商店那种小标签）也不选"
  );
});

test("仓库里第一张图：svg、文件名带 logo / icon / badge 的、小图标级别的小图都不选", () => {
  // ponytail：assets 里一堆 svg 图表和 logo，真正能当封面的是 banner 和截图
  const ponytail = repositoryImagePaths(
    files([
      ["assets/benchmark-3model.svg", 2753],
      ["assets/braids-logo-dark.svg", 11258],
      ["assets/codex-icon.png", 8890],
      ["assets/logo-dark.png", 132499],
      ["assets/logo.png", 567655],
      ["assets/stories-banner.png", 28932],
      ["assets/band/band.png", 133464],
    ])
  );
  assert.deepEqual(ponytail, [
    "assets/stories-banner.png",
    "assets/band/band.png",
  ]);
  // hyperframes：图标和 logo 都不小（25KB、60KB），靠名字认出来
  assert.deepEqual(
    repositoryImagePaths(
      files([
        ["assets/icon.png", 25268],
        ["assets/logo.png", 60586],
        ["docs/favicon.svg", 1114],
        ["docs/readme/download-app.svg", 616],
      ])
    ),
    []
  );
  // cat-catch：img 文件夹里是 1KB 以下的按钮小图，README 文件夹里才是界面截图；二维码不选
  assert.deepEqual(
    repositoryImagePaths(
      files([
        ["img/aria2.png", 852],
        ["img/copy.png", 292],
        ["img/icon128.png", 3734],
        ["README/edgeqrcode.png", 23767],
        ["README/popup.png", 115413],
      ])
    ),
    ["README/popup.png"]
  );
  assert.equal(minRepositoryImageBytes, 10 * 1024);
});

test("仓库里第一张图的顺序：名字带截图、预览、演示意思的先 → 文件夹优先级 → 离仓库根近的先 → 文件名", () => {
  assert.deepEqual(
    repositoryImagePaths(
      files([
        ["assets/architecture.png", 60000],
        ["docs/images/config.png", 60000],
        ["docs/guide.png", 60000],
        ["assets/demo.gif", 900000],
        ["screenshots/b.png", 60000],
        ["screenshots/a.png", 60000],
        ["preview.png", 60000],
        ["cover.png", 60000],
        ["src/assets/screenshot.png", 60000],
        ["tests/fixtures/screenshot.png", 60000],
        ["node_modules/pkg/docs/screenshot.png", 60000],
        ["docs/sponsors/acme.png", 60000],
        ["docs/huge.gif", 11 * 1024 * 1024],
      ])
    ),
    [
      "screenshots/a.png",
      "screenshots/b.png",
      "assets/demo.gif",
      "preview.png",
      "docs/guide.png",
      "docs/images/config.png",
      "assets/architecture.png",
    ],
    "根目录只认名字带截图意思的；源码、测试、依赖、赞助商图和超过 10MB 的都不选"
  );
});

test("仓库里第一张图：读一次文件列表，按顺序下载原图；空仓库返回空；都下载不下来报下载失败", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const readerFor = (
    tree: Response,
    images: Record<string, () => Response> = {}
  ) =>
    createGitHubRepositoryReader({
      fetch: async (input, init) => {
        const url = String(input);
        requests.push({ url, init });
        if (url.includes("/git/trees/")) return tree.clone();
        const respond = images[url];
        return respond ? respond() : new Response("", { status: 404 });
      },
    });
  const address = { owner: "acme", name: "tool" };
  const tree = (entries: Array<Record<string, unknown>>) =>
    new Response(JSON.stringify({ tree: entries, truncated: false }));

  const image = await readerFor(
    tree([
      { path: "docs", type: "tree" },
      { path: "docs/shot one.png", type: "blob", size: 50000 },
      { path: "docs/zz.png", type: "blob", size: 50000 },
    ]),
    {
      "https://raw.githubusercontent.com/acme/tool/HEAD/docs/shot%20one.png":
        () => new Response("not an image"),
      "https://raw.githubusercontent.com/acme/tool/HEAD/docs/zz.png": () =>
        new Response(png, { headers: { "content-type": "image/png" } }),
    }
  ).readRepositoryImage(address, "token-1");
  assert.deepEqual(image, png, "第一张下载下来不是图片，换下一张");
  assert.equal(
    requests[0]?.url,
    "https://api.github.com/repos/acme/tool/git/trees/HEAD?recursive=1"
  );
  assert.equal(
    new Headers(requests[0]?.init?.headers).get("authorization"),
    "Bearer token-1"
  );
  assert.equal(
    new Headers(requests[1]?.init?.headers).get("authorization"),
    null,
    "下载原图不带 GitHub 授权"
  );

  assert.equal(
    await readerFor(new Response("", { status: 409 })).readRepositoryImage(
      address,
      "token"
    ),
    null,
    "空仓库"
  );
  assert.equal(
    await readerFor(
      tree([{ path: "docs/logo.png", type: "blob", size: 50000 }])
    ).readRepositoryImage(address, "token"),
    null,
    "没有能用的图"
  );
  await assert.rejects(
    readerFor(tree([{ path: "docs/a.png", type: "blob", size: 50000 }]), {
      "https://raw.githubusercontent.com/acme/tool/HEAD/docs/a.png": () =>
        new Response("", { status: 503 }),
    }).readRepositoryImage(address, "token"),
    (error: unknown) =>
      error instanceof GitHubRepositoryError &&
      error.message === "仓库里的图片下载失败（图片服务器返回 503）"
  );
  await assert.rejects(
    readerFor(new Response("", { status: 401 })).readRepositoryImage(
      address,
      "token"
    ),
    (error: unknown) =>
      error instanceof GitHubRepositoryError && error.code === "unauthorized"
  );
});
