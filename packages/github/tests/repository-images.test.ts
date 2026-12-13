import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GitHubRepositoryError,
  createGitHubRepositoryReader,
  minRepositoryImageBytes,
  repositoryImagePaths,
} from "../index.ts";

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
