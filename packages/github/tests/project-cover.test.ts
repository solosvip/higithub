import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GitHubRepositoryError,
  createGitHubRepositoryReader,
} from "../index.ts";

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
