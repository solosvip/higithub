// 向量接口和「意思相近的」：不填零请求；填了先问再补算；搜索补得上；接口坏了不耽误按字面找
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { afterEach, test } from "node:test";

import { EmbeddingError } from "../../vectors/index.ts";
import { databasePath, embeddings, fake, serverUrl } from "./fake-site.ts";
import {
  collectRepository,
  collectionIdOf,
  homeData,
  login,
  loginAs,
  seedCollections,
  settingsPost,
  waitForSettings,
  waitUntil,
  withCatalogOf,
} from "./visitor.ts";

const key = "private-vector-key";
const save = (cookie: string, model: string, apiKey = "") =>
  settingsPost(cookie, "/settings/data/vector", [
    ["baseUrl", "https://vectors.example.com/v1"],
    ["model", model],
    ["apiKey", apiKey],
  ]);
const backfill = (cookie: string) =>
  settingsPost(cookie, "/settings/data/vector/backfill");
const similar = async (cookie: string, q: string, where = "mine") =>
  settingsPost(cookie, "/similar", [
    ["q", q],
    ["where", where],
  ]);
const progressWhen = async (cookie: string, phase: string) =>
  (
    await waitForSettings(
      cookie,
      ({ interfaces }) => interfaces.vector.progress.phase === phase
    )
  ).interfaces.vector.progress;
const textsAsked = () => embeddings.flatMap(({ texts }) => texts);

/** 造一条写着 PPT、一个字都没提「幻灯片」的 */
function seedSlides(owner: string, prefix: string): string {
  const [name = ""] = seedCollections(owner, prefix, 1);
  withCatalogOf(owner, (catalog) => {
    const item = catalog
      .listCollections()
      .find(({ repository }) => repository.name === name);
    assert.ok(item);
    catalog.reorganizeCollection(item.id, {
      ...item.organization,
      oneLine: "一句话生成 PPT",
      categoryId: item.category.id,
    });
  });
  return name;
}

afterEach(() => {
  fake.embedderFailure = null;
  embeddings.length = 0;
});

test("没填向量接口：收藏、搜索都照常，一次向量请求都没有", async () => {
  const cookie = await login();
  seedCollections("owner", "plain", 24);
  await collectRepository(cookie, "https://github.com/example/new-tool");
  const data = (await homeData(cookie)) as { similar?: boolean };
  assert.equal(data.similar, false, "页面知道不用去问意思相近的");
  assert.deepEqual((await similar(cookie, "做幻灯片的")).body, {
    ids: [],
    left: 0,
  });
  assert.equal((await backfill(cookie)).status, 409);
  assert.deepEqual(embeddings, []);
});

test("第一次填好：先说清要算几个、不动手；点头以后才补算。密钥哪里都看不到", async () => {
  const cookie = await login();
  const slides = seedSlides("owner", "deck");
  assert.equal((await save(cookie, "model-a")).status, 400, "第一次要填密钥");
  const saved = await save(cookie, "model-a", key);
  assert.equal(saved.status, 200);
  const { progress, filled } = saved.body.settings.interfaces.vector;
  assert.equal(filled, true);
  const total = (await homeData(cookie)).items.length;
  assert.equal(total, 26);
  assert.deepEqual(
    [progress.phase, progress.ready, progress.total, progress.calls],
    ["ask", 0, total, 3]
  );
  assert.deepEqual(textsAsked(), [], "没点头就不花钱");

  assert.equal((await backfill(cookie)).status, 200);
  assert.equal((await progressWhen(cookie, "done")).ready, total);
  assert.equal(textsAsked().length, total, "每个只算一次");
  assert.equal(embeddings.length, 3, "十个一批");

  for (const path of ["/settings", "/", "/exports/data.json"]) {
    const page = await fetch(serverUrl(path), { headers: { cookie } });
    assert.doesNotMatch(await page.text(), new RegExp(key, "u"), path);
  }
  assert.doesNotMatch(JSON.stringify(saved.body), new RegExp(key, "u"));
  const database = new DatabaseSync(databasePath, { readOnly: true });
  const row = database
    .prepare("SELECT api_key_ciphertext AS stored FROM vector_configuration")
    .get();
  database.close();
  assert.ok(row?.stored);
  assert.doesNotMatch(String(row.stored), new RegExp(key, "u"), "加密存放");

  const data = (await homeData(cookie)) as { similar?: boolean };
  assert.equal(data.similar, true, "有算过的了，搜索时去问意思相近的");
  // 用词不同、意思相同的找得到；同一句话再问不再花钱
  assert.ok(embeddings.every(({ purpose }) => purpose === "document"));
  embeddings.length = 0;
  const found = await similar(cookie, "做幻灯片的");
  assert.deepEqual(found.body, {
    ids: [Number(await collectionIdOf(cookie, slides))],
    left: 0,
  });
  await similar(cookie, "做幻灯片的");
  assert.deepEqual(embeddings, [
    { model: "model-a", texts: ["做幻灯片的"], purpose: "query" },
  ]);
});

test("新收的、重新整理过的、手改了简介的、从归档里恢复的，各自动算一次", async () => {
  // 另开一位：他名下就这一个，算了几次数得清
  const cookie = await loginAs("solo", 78);
  await settingsPost(cookie, "/settings/sharing", [["shared", "0"]]);
  await save(cookie, "model-a", key);
  const times = (count: number, message: string) =>
    waitUntil(() => textsAsked().length === count, message);
  await collectRepository(cookie, "https://github.com/example/slow-tool");
  await times(1, "新收的没有算向量");
  assert.match(textsAsked()[0] ?? "", /^slow-tool\n/u);

  const id = await collectionIdOf(cookie, "slow-tool");
  await settingsPost(cookie, `/collections/${id}/archive`);
  await settingsPost(cookie, `/collections/${id}/restore`);
  await times(2, "恢复的没有补上");
  await progressWhen(cookie, "done");

  const reorganize = async (mode: string) => {
    await settingsPost(cookie, "/settings/reorganize/start", [["mode", mode]]);
    await waitForSettings(
      cookie,
      ({ reorganize: { run } }) => run?.phase === "done"
    );
    await settingsPost(cookie, "/settings/reorganize/finish");
  };
  // 这一条没经过网站、没算过向量，正好拿来只重挑标签
  seedCollections("solo", "solo", 1, { usage: ["AI 应用开发"], tech: ["Go"] });
  await reorganize("tags");
  await reorganize("all");
  await times(3, "重新整理过的没有重算");
  assert.ok(
    textsAsked().every((text) => text.startsWith("slow-tool\n")),
    "只重挑标签的文字没变，不重算"
  );

  const edit = (oneLine: string, tag: string) =>
    settingsPost(cookie, `/collections/${id}/edit`, [
      ["oneLine", oneLine],
      ["usageTag", tag],
    ]);
  await edit("给猫拍照的小工具", "AI 应用开发");
  await times(4, "手改了简介的没有重算");
  assert.match(textsAsked()[3] ?? "", /给猫拍照的小工具/u);
  await edit("给猫拍照的小工具", "自动化");
  // 再来回一趟：真排上了的话，这时已经算完
  await waitForSettings(cookie, () => true);
  assert.equal(textsAsked().length, 4, "只改了标签，不重算");
});

test("换了模型：先说明要全部重算，点头前旧的不拿来混着比、也不花钱", async () => {
  const cookie = await login();
  await progressWhen(cookie, "done");
  embeddings.length = 0;
  const saved = await save(cookie, "model-b");
  const { progress } = saved.body.settings.interfaces.vector;
  assert.equal(progress.phase, "ask");
  assert.equal(progress.ready, 0);
  assert.equal(progress.changedModel, true);
  assert.deepEqual((await similar(cookie, "做幻灯片的")).body.ids, []);
  assert.deepEqual(embeddings, []);

  await backfill(cookie);
  const done = await progressWhen(cookie, "done");
  assert.equal(textsAsked().length, done.total);
  assert.ok(embeddings.every(({ model }) => model === "model-b"));
});

test("接口坏了：搜索说清原因；补算停下来留着进度，修好了接着算", async () => {
  const cookie = await login();
  const broken = new EmbeddingError(
    "向量接口报错（HTTP 401）：坏钥匙",
    "setup"
  );
  fake.embedderFailure = () => broken;
  const refused = await similar(cookie, "没问过的一句话");
  assert.equal(refused.status, 502);
  assert.match(refused.body.error, /坏钥匙/u);
  const tested = await settingsPost(cookie, "/settings/data/vector/test");
  assert.deepEqual(tested.body.test, { ok: false, message: broken.message });

  // 第二批开始坏：第一批算好的留着
  await save(cookie, "model-c");
  embeddings.length = 0;
  fake.embedderFailure = () => (embeddings.length > 1 ? broken : null);
  await backfill(cookie);
  const stopped = await progressWhen(cookie, "stopped");
  assert.equal(stopped.ready, 10);
  assert.equal(stopped.reason, broken.message);
  assert.equal(embeddings.length, 2, "这类毛病不反复去撞");

  fake.embedderFailure = null;
  embeddings.length = 0;
  await backfill(cookie);
  const done = await progressWhen(cookie, "done");
  assert.equal(textsAsked().length, done.total - 10, "算过的不再算");
});

test("偶尔限流的隔一会儿再试；一次只收一段、或单单不收某一段的也能算完", async () => {
  const cookie = await login();
  await save(cookie, "model-d");
  embeddings.length = 0;
  fake.embedderFailure = (texts) => {
    if (embeddings.length === 1) return new EmbeddingError("太快了", "later");
    if (texts.length > 1) return new EmbeddingError("只收一段", "input");
    return texts[0]?.startsWith("plain-3\n")
      ? new EmbeddingError("这段不收", "input")
      : null;
  };
  await backfill(cookie);
  const done = await progressWhen(cookie, "done");
  assert.equal(done.rejected, 1);
  assert.equal(done.reason, null);
});

test("每一段都不收，是设置不对：停下来，不把它们都记成不收的", async () => {
  const cookie = await login();
  await save(cookie, "model-e");
  fake.embedderFailure = () => new EmbeddingError("没有这个模型", "input");
  await backfill(cookie);
  const stopped = await progressWhen(cookie, "stopped");
  assert.equal(stopped.ready, 0);
  assert.equal(stopped.rejected, 0);
  assert.equal(stopped.reason, "没有这个模型");
  assert.ok(embeddings.length <= 4, "试几段都不行就停");
});

test("朋友页：用我自己的接口，朋友的收藏头一次用到时算一次存下", async () => {
  await loginAs("pal", 77);
  const slides = seedSlides("pal", "pal-deck");
  seedCollections("pal", "pal", 24);
  const pal = await loginAs("pal", 77);
  await settingsPost(pal, "/settings/sharing", [["shared", "1"]]);
  const cookie = await login();
  await save(cookie, "model-a");
  await backfill(cookie);
  await progressWhen(cookie, "done");
  embeddings.length = 0;

  const first = await similar(cookie, "做幻灯片的", "friends");
  assert.equal(first.body.left, 25, "告诉页面还有几个没算");
  await waitUntil(
    async () =>
      (await similar(cookie, "做幻灯片的", "friends")).body.left === 0,
    "朋友的收藏没有算完"
  );
  const { body } = await similar(cookie, "做幻灯片的", "friends");
  const theirs = withCatalogOf("pal", (catalog) =>
    catalog
      .listCollections()
      .find(({ repository }) => repository.name === slides)
  );
  assert.deepEqual(body.ids, [theirs?.id]);
  assert.equal(
    textsAsked().filter((text) => text.startsWith("pal")).length,
    25
  );
  // 朋友自己没填：他那边什么都没有，也不花他的钱
  assert.deepEqual((await similar(pal, "做幻灯片的")).body.ids, []);

  // 朋友不再公开：向量早就算好存着了，也不能再从这里漏出来
  await settingsPost(pal, "/settings/sharing", [["shared", "0"]]);
  const hidden = await similar(cookie, "做幻灯片的", "friends");
  assert.ok(theirs && !hidden.body.ids.includes(theirs.id));
});
