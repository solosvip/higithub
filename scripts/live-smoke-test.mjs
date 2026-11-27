import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { openCatalog } from "../packages/catalog/index.ts";
import { createGitHubRepositoryReader } from "../packages/github/index.ts";
import { createOpenAICompatibleOrganizer } from "../packages/organizer/index.ts";

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`真实验收缺少环境变量 ${name}`);
  return value;
};

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-live-"));
const store = openCatalog(path.join(directory, "live.sqlite"));

try {
  const owner = store.resolveUser({
    githubId: 1,
    login: "live-smoke",
    name: null,
    avatarUrl: null,
  });
  if (owner.status !== "ok") throw new Error("无法创建验收用户");
  const catalog = store.forUser(owner.user.id);
  const repository = await createGitHubRepositoryReader().read(
    "https://github.com/openai/openai-node",
    required("LIVE_TEST_GITHUB_TOKEN")
  );
  assert.equal(repository.id, 81_598_961, "固定仓库身份发生变化");
  assert.equal(repository.fullName.toLocaleLowerCase(), "openai/openai-node");
  assert.ok(repository.readme && repository.readme.length > 100);

  const categories = catalog
    .listCategories()
    .filter((category) => category.enabled)
    .map(({ id, name, parentId }) => ({ id, name, parentId, path: name }));
  const organization = await createOpenAICompatibleOrganizer({
    baseUrl: required("AI_BASE_URL"),
    apiKey: required("AI_API_KEY"),
    model: required("AI_MODEL"),
  }).organize({ repository, categories });
  assert.ok(/[\u3400-\u9fff]/u.test(organization.oneLine));
  assert.ok(
    categories.some((category) => category.id === organization.categoryId)
  );

  const draft = catalog.createDraft(repository);
  catalog.saveDraftOrganization(draft.id, organization);
  catalog.confirmDraft({
    id: draft.id,
    categoryId: organization.categoryId,
    usageTags: organization.usageTags,
    techTags: organization.techTags,
  });
  const results = catalog.searchCollections({
    query: organization.oneLine.slice(0, 8),
    sort: "recent",
  });
  assert.equal(results.length, 1);
  assert.equal(results[0]?.repository.id, repository.id);
  console.log(
    "真实链路验收通过：GitHub 1 个固定样本，AI 1 次调用，保存与搜索正常"
  );
} finally {
  store.close();
  await rm(directory, { recursive: true, force: true });
}
