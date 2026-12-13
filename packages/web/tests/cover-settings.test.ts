import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import sharp from "sharp";

import {
  coverPrompt,
  defaultCoverPromptTemplate,
  maxCoverPromptLength,
} from "../../covers/index.ts";
import {
  saveImageConfiguration,
  waitForCoverTask,
  waitForCoversIdle,
} from "./cover-steps.ts";
import {
  databasePath,
  fake,
  imageGenerations,
  serverUrl,
} from "./fake-site.ts";
import {
  collectRepository,
  collectionIdOf,
  login,
  loginAs,
  requiredMatch,
  settingsOf,
  settingsPost,
  waitForSettings,
} from "./visitor.ts";

test("封面生成配置：每人一份，保存后显示已配置；密钥不回显、加密存放、不进业务导出；同时生成数量默认 4、可以改", async () => {
  const cookie = await login();
  const image = async (sessionCookie = cookie) =>
    (await settingsOf(sessionCookie)).interfaces.image;
  const save = (fields: Record<string, string>) =>
    settingsPost(cookie, "/settings/data/cover", Object.entries(fields));

  const before = await image();
  assert.equal(before.filled, false, "还没配置");
  assert.equal(before.concurrency, 4, "默认同时生成 4 张");

  const saved = await save({
    baseUrl: "https://img.example.com/v1/",
    model: "test-image-model",
    apiKey: "private-image-key",
    concurrency: "6",
  });
  assert.equal(saved.status, 200);
  const after = saved.body.settings.interfaces.image;
  assert.equal(after.filled, true);
  assert.equal(after.baseUrl, "https://img.example.com/v1");
  assert.equal(after.model, "test-image-model");
  assert.equal(after.concurrency, 6);
  assert.doesNotMatch(
    JSON.stringify(saved.body),
    /private-image-key/u,
    "回给页面的数据里没有密钥"
  );
  assert.doesNotMatch(
    await (await fetch(serverUrl("/settings"), { headers: { cookie } })).text(),
    /private-image-key/u,
    "页面上不回显密钥"
  );

  const inspection = new DatabaseSync(databasePath, { readOnly: true });
  const ciphertext = String(
    inspection
      .prepare("SELECT api_key_ciphertext FROM image_configuration LIMIT 1")
      .get()?.api_key_ciphertext
  );
  inspection.close();
  assert.doesNotMatch(ciphertext, /private-image-key/u, "密钥加密存放");

  const invalid = await save({
    baseUrl: "https://img.example.com/v1",
    model: "test-image-model",
    concurrency: "0",
  });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /同时生成的数量要在 1 到 8 之间/u);
  const tooMany = await save({
    baseUrl: "https://other.example.com/v1",
    model: "test-image-model",
    concurrency: "9",
  });
  assert.equal(tooMany.status, 400, "超过 8 也不收");
  const kept = await image();
  assert.equal(kept.baseUrl, "https://img.example.com/v1", "写错的没存进去");
  assert.equal(kept.concurrency, 6);
  assert.equal(kept.filled, true, "状态仍按已经保存的那份显示");

  const exported = await (
    await fetch(serverUrl("/exports/data.json"), { headers: { cookie } })
  ).text();
  assert.doesNotMatch(exported, /private-image-key/u, "业务导出不含密钥");

  const friendCookie = await loginAs("cover-config-friend", 191);
  assert.equal(
    (await image(friendCookie)).filled,
    false,
    "朋友那边是自己的一份"
  );
});

test("封面生成的额外参数：可选，存成 JSON；写错的不收、原来那份还在；测试生成带着它", async () => {
  const cookie = await loginAs("cover-extra-user", 195);
  const image = async () => (await settingsOf(cookie)).interfaces.image;
  const save = (extraParameters: string) =>
    settingsPost(cookie, "/settings/data/cover", [
      ["baseUrl", "https://img.example.com/v1"],
      ["model", "extra-params-model"],
      ["apiKey", "extra-image-key"],
      ["concurrency", "2"],
      ["extraParameters", extraParameters],
    ]);

  assert.equal((await image()).extra, "", "一开始是空的");

  assert.equal(
    (await save('{ "quality": "high", "resolution": "1k" }')).status,
    200
  );
  const saved = (await image()).extra;
  assert.equal(saved, '{"quality":"high","resolution":"1k"}');

  for (const [typed, message] of [
    ["quality: high", /额外参数要写成 JSON/u],
    ['{"model": "别的模型"}', /额外参数里不能写 model、prompt、n/u],
  ] as const) {
    const rejected = await save(typed);
    assert.equal(rejected.status, 400, typed);
    assert.match(rejected.body.error, message);
  }
  assert.equal((await image()).extra, saved, "写错的不收，原来那份还在");

  await save(saved);
  assert.equal(
    (await settingsPost(cookie, "/settings/data/cover/test")).status,
    200
  );
  await waitForSettings(
    cookie,
    (settings) => settings.interfaces.image.cover?.phase !== "running"
  );
  assert.deepEqual(
    imageGenerations.at(-1)?.configuration.extraParameters,
    { quality: "high", resolution: "1k" },
    "测试生成带着额外参数"
  );

  assert.equal((await save("")).status, 200);
  assert.equal((await image()).extra, "", "留空就是不加额外参数");
});

test(
  "测试生成：后台用示例项目生成，设置页先显示正在生成并跟着刷新，好了显示压缩好的图片和用时；失败时显示服务商原话",
  { timeout: 10_000 },
  async () => {
    const cookie = await login();
    const cover = async () => (await settingsOf(cookie)).interfaces.image.cover;
    const save = (model: string) =>
      settingsPost(cookie, "/settings/data/cover", [
        ["baseUrl", "https://img.example.com/v1"],
        ["model", model],
        ...(model === "test-image-model"
          ? [["apiKey", "private-image-key"] as [string, string]]
          : []),
        ["concurrency", "4"],
      ]);
    const startTest = () => settingsPost(cookie, "/settings/data/cover/test");
    const waitForResult = async () =>
      (
        await waitForSettings(
          cookie,
          (settings) => settings.interfaces.image.cover?.phase !== "running"
        )
      ).interfaces.image.cover;

    await save("test-image-model");
    let release = (): void => undefined;
    fake.imageGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const started = await startTest();
      assert.equal(started.status, 200);
      assert.equal(
        started.body.settings.interfaces.image.cover?.phase,
        "running",
        "点了马上看到正在生成（页面据此每 3 秒问一次进度）"
      );
      const invalid = await settingsPost(cookie, "/settings/data/cover", [
        ["baseUrl", "https://img.example.com/v1"],
        ["model", "test-image-model"],
        ["concurrency", "0"],
      ]);
      assert.equal(invalid.status, 400, "生成期间保存出错照样报错");
      assert.equal((await cover())?.phase, "running", "测试还在跑");
    } finally {
      release();
      fake.imageGate = null;
    }

    const done = await waitForResult();
    assert.equal(done?.phase, "ok");
    assert.equal(typeof done.seconds, "number", "写明用了几秒");
    const picture = Buffer.from(
      requiredMatch(done.image, /^data:image\/webp;base64,(.+)$/u),
      "base64"
    );
    const metadata = await sharp(picture).metadata();
    assert.deepEqual(
      [metadata.format, metadata.width, metadata.height],
      ["webp", 1280, 640],
      "显示的是统一压缩后的样子"
    );
    const samplePrompt = coverPrompt({
      name: "ExampleTool",
      introduction:
        "A command-line tool that turns project notes into a searchable local library.",
    });
    const generation = imageGenerations.find(
      (item) =>
        item.prompt === samplePrompt &&
        item.configuration.model === "test-image-model"
    );
    assert.deepEqual(
      [
        generation?.configuration.baseUrl,
        generation?.configuration.model,
        generation?.configuration.apiKey,
      ],
      ["https://img.example.com/v1", "test-image-model", "private-image-key"]
    );
    assert.ok(generation, "用固定的示例项目，提示词就是那三行");

    await save("broken-model");
    assert.equal(await cover(), null, "改了配置，上一次的测试结果就清掉");
    assert.equal((await startTest()).status, 200);
    const failed = await waitForResult();
    assert.equal(failed?.phase, "fail");
    assert.match(
      failed.message,
      /生图接口报错（HTTP 401）：令牌无效，请检查 API Key/u,
      "失败时显示服务商原话"
    );
    assert.equal(
      imageGenerations.findLast(
        (item) =>
          item.prompt === samplePrompt &&
          item.configuration.model === "broken-model"
      )?.configuration.apiKey,
      "private-image-key",
      "密钥留空保存时沿用原来的"
    );
  }
);

test(
  "封面提示词放在设置里：默认是作者在用的第 3 版；改了保存后，重新生成和测试生成都按自己的画；少了占位符不让存、刚写的不丢；能恢复默认",
  { timeout: 15_000 },
  async () => {
    const cookie = await login();
    await saveImageConfiguration(cookie, "test-image-model");
    const prompt = async () => (await settingsOf(cookie)).interfaces.image;
    const post = (path: string, fields: Record<string, string> = {}) =>
      settingsPost(cookie, path, Object.entries(fields));

    assert.equal((await prompt()).prompt, defaultCoverPromptTemplate);
    assert.equal((await prompt()).promptCustom, false);

    const mine = "给 {项目名} 画一张极简封面：{项目介绍}";
    const saved = await post("/settings/data/cover/prompt", { prompt: mine });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.settings.interfaces.image.prompt, mine);
    assert.equal(saved.body.settings.interfaces.image.promptCustom, true);

    await collectRepository(
      cookie,
      "https://github.com/example/no-cover-prompt-custom"
    );
    const id = Number(await collectionIdOf(cookie, "no-cover-prompt-custom"));
    await waitForCoverTask(id);
    await waitForCoversIdle();
    await post(`/collections/${id}/cover/regenerate`);
    assert.equal((await waitForCoverTask(id)).status, "saved");
    assert.ok(
      imageGenerations.some(
        (item) =>
          item.prompt ===
          "给 no-cover-prompt-custom 画一张极简封面：no-cover-prompt-custom repository"
      ),
      "重新生成按自己的提示词画"
    );

    await post("/settings/data/cover/test");
    await waitForSettings(
      cookie,
      (settings) => settings.interfaces.image.cover?.phase !== "running"
    );
    assert.ok(
      imageGenerations.some((item) =>
        item.prompt.startsWith("给 ExampleTool 画一张极简封面：A command-line")
      ),
      "测试生成也按自己的提示词画"
    );

    const broken = await post("/settings/data/cover/prompt", {
      prompt: "画一张好看的封面",
    });
    assert.equal(broken.status, 400);
    assert.match(broken.body.error, /要留着 \{项目名\}/u);
    assert.equal((await prompt()).prompt, mine, "原来存的不变");

    const reset = await post("/settings/data/cover/prompt/reset");
    assert.equal(reset.status, 200);
    assert.equal((await prompt()).prompt, defaultCoverPromptTemplate);
    assert.equal((await prompt()).promptCustom, false);
  }
);

test("封面提示词写满 4000 字也存得下（中文提交时一个字约占 9 个字节）；再长的回到设置页说太长，不跳报错页", async () => {
  const cookie = await login();
  const post = (prompt: string) =>
    fetch(serverUrl("/settings/data/cover/prompt"), {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ prompt }),
      redirect: "manual",
    });
  const full = "{项目名}{项目介绍}".padEnd(maxCoverPromptLength, "汉");
  assert.equal(full.length, maxCoverPromptLength);
  assert.equal((await post(full)).status, 303);
  assert.equal(
    (await settingsOf(cookie)).interfaces.image.prompt,
    full,
    "存下的就是这 4000 字"
  );

  const tooLong = await post("{项目名}{项目介绍}".padEnd(8_000, "汉"));
  assert.equal(tooLong.status, 400);
  const page = await tooLong.text();
  assert.match(page, /提示词太长/u);
  assert.doesNotMatch(page, /页面暂时不可用/u);
});
