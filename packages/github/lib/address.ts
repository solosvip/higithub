// 认 GitHub 仓库网址：各种写法归成同一个仓库
import { GitHubRepositoryError } from "./api.ts";

export interface RepositoryAddress {
  owner: string;
  name: string;
  canonicalUrl: string;
}

const reservedOwners = new Set([
  "about",
  "apps",
  "collections",
  "customer-stories",
  "enterprise",
  "events",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "organizations",
  "pricing",
  "pulls",
  "search",
  "settings",
  "sponsors",
  "topics",
  "trending",
  "users",
]);

export function normalizeGitHubRepositoryUrl(input: string): RepositoryAddress {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new GitHubRepositoryError("invalid_url", "请输入 GitHub 仓库链接");
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    (url.hostname !== "github.com" && url.hostname !== "www.github.com")
  ) {
    throw new GitHubRepositoryError("invalid_url", "这不是 GitHub 仓库链接");
  }
  let segments: string[];
  try {
    segments = url.pathname
      .split("/")
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    throw new GitHubRepositoryError("invalid_url", "GitHub 仓库链接格式无效");
  }
  const owner = segments[0];
  const rawName = segments[1];
  if (
    !owner ||
    !rawName ||
    reservedOwners.has(owner.toLocaleLowerCase("en-US")) ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u.test(owner)
  ) {
    throw new GitHubRepositoryError("invalid_url", "链接没有指向 GitHub 仓库");
  }
  const name = rawName.replace(/\.git$/iu, "");
  if (!name || !/^[A-Za-z0-9_.-]+$/u.test(name)) {
    throw new GitHubRepositoryError("invalid_url", "GitHub 仓库名称无效");
  }
  return {
    owner,
    name,
    canonicalUrl: `https://github.com/${owner}/${name}`,
  };
}
