import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GitHubRepositoryError,
  createGitHubRepositoryReader,
} from "../index.ts";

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
<div class="markdown-heading"><h2 class="heading-element">Install</h2><a id="user-content-install" class="anchor" \
aria-label="Permalink: Install" href="#install"><svg class="octicon octicon-link" viewBox="0 0 16 16"><path d="M7.775 3.275"></path></svg></a></div>
<p align="center"><a href="#install">跳到安装</a> <a href="docs/guide.md">指南</a> <a href="/LICENSE">许可</a> \
<a href="https://example.com/?a=1&amp;b=2" target="_self">官网</a></p>
<p><img src="docs/shot.png" alt="截图"> <img src="https://camo.githubusercontent.com/abc" alt="徽章"> <img src="./logo.svg" onerror="alert(1)"> \
<img src="//cdn.example.com/a.png"></p>
<pre><code>const one = 1; if (a < b) {}</code></pre>
<video src="https://github.com/user-attachments/assets/abc" controls="controls" muted="muted" autoplay class="d-block" style="max-height:640px"></video>
<video><source src="demo.mp4" type="video/mp4"><source src="javascript:alert(8)"></video>
<p><a href="javascript:alert(1)">坏链接一</a> <a href="${"\u0001"}javascript:alert(2)">坏链接二</a> <a href="jav${"\t"}ascript:alert(3)">坏链接三</a> \
<img/onerror=alert(4) src="x.png"> <a href="x" onclick='alert(5)' style="color:red">样式</a></p>
<scr<script>ipt>alert(6)</script><style>body{display:none}</style><iframe src="https://evil.example"></iframe><table><tr>\
<td colspan="2" onmouseover="alert(7)">格</td></tr></table>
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
      "Claude Code on Kimi. Codex on DeepSeek. Switch any of them from the menu bar. " +
        "One local gateway serves them all, and when a quota runs out, it quietly moves on to the next account.",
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
