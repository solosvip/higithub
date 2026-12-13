// 收藏库测试共用：每个测试文件各开一个临时收藏库，和建收藏、建用户的小工具
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";

import {
  type Catalog,
  type CatalogStore,
  type User,
  openCatalog,
} from "../index.ts";

interface CollectionInput {
  id: number;
  owner: string;
  name: string;
  description: string;
  language: string;
  categoryId: string;
  oneLine: string;
  usageTags: string[];
  techTags: string[];
  stars: number;
  source?: "stars" | "manual";
  starredAt?: string;
}

export const directory = await mkdtemp(
  path.join(tmpdir(), "hotgithub-catalog-")
);
export const store = openCatalog(path.join(directory, "catalog.sqlite"));
export const catalog = store.forUser(resolveUserOrThrow(store, 1, "owner").id);

after(async () => {
  store.close();
  await rm(directory, { recursive: true, force: true });
});

export function saveCollection(input: CollectionInput): void {
  const draft = catalog.createDraft({
    id: input.id,
    owner: input.owner,
    name: input.name,
    fullName: `${input.owner}/${input.name}`,
    canonicalUrl: `https://github.com/${input.owner}/${input.name}`,
    description: input.description,
    topics: [],
    primaryLanguage: input.language,
    license: null,
    stars: input.stars,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  catalog.saveDraftOrganization(draft.id, {
    oneLine: input.oneLine,
    detailedSummary: `${input.oneLine}，并提供清晰的工作流程。`,
    capabilities: ["快速查找", "自动整理"],
    scenarios: ["日常工作", "团队协作"],
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    newCategorySuggestion: null,
  });
  catalog.confirmDraft({
    id: draft.id,
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    source: input.source,
  });
}

export function resolveUserOrThrow(
  store: CatalogStore,
  githubId: number,
  login: string
): User {
  const resolved = store.resolveUser({
    githubId,
    login,
    name: null,
    avatarUrl: null,
  });
  if (resolved.status !== "ok") throw new Error("测试用户创建失败");
  return resolved.user;
}

export const visitor = (githubId: number, login: string) => ({
  githubId,
  login,
  name: null,
  avatarUrl: null,
});

export function saveCollectionFor(
  target: Catalog,
  input: CollectionInput
): void {
  const draft = target.createDraft({
    id: input.id,
    owner: input.owner,
    name: input.name,
    fullName: `${input.owner}/${input.name}`,
    canonicalUrl: `https://github.com/${input.owner}/${input.name}`,
    description: input.description,
    topics: [],
    primaryLanguage: input.language,
    license: null,
    stars: input.stars,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  target.saveDraftOrganization(draft.id, {
    oneLine: input.oneLine,
    detailedSummary: `${input.oneLine}，并提供清晰的工作流程。`,
    capabilities: ["快速查找", "自动整理"],
    scenarios: ["日常工作", "团队协作"],
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    newCategorySuggestion: null,
  });
  target.confirmDraft({
    id: draft.id,
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    source: input.source,
    starredAt: input.starredAt,
  });
}

export const starredInput = (
  id: number,
  name: string,
  extra: Partial<CollectionInput> = {}
): CollectionInput => ({
  id,
  owner: "stargazer",
  name,
  description: `${name} 的 GitHub 简介`,
  language: "Go",
  categoryId: "development",
  oneLine: `${name} 的中文用途`,
  usageTags: ["点星测试"],
  techTags: ["Go"],
  stars: id,
  ...extra,
});
