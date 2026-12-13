// 把 GitHub 接口返回的内容认成仓库快照和星标条目
import { GitHubRepositoryError } from "./api.ts";

export interface RepositorySnapshot {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  canonicalUrl: string;
  ownerAvatarUrl?: string | null;
  description: string | null;
  topics: string[];
  primaryLanguage: string | null;
  license: { name: string; spdxId: string } | null;
  stars: number;
  archived: boolean;
  updatedAt: string;
  readme: string | null;
  /**
   * README 简介：README 里标题下面、第一个小标题之前的正文，原话照搬，画封面时用。
   * README 不存，这一段跟着收藏存下来；封面功能上线前收的老收藏没有这一项。
   */
  readmeIntroduction?: string | null;
}

export interface StarredRepository {
  id: number;
  fullName: string;
  canonicalUrl: string;
  /** 在 GitHub 上点星的时间（ISO 字符串）；GitHub 没给时是 null */
  starredAt: string | null;
  /** 星标列表里顺带给的简况：还没整理好的时候先拿它摆在墙上 */
  about?: StarredAbout;
}

export interface StarredAbout {
  description: string | null;
  language: string | null;
  license: string | null;
  stars: number;
  avatarUrl: string | null;
}

export interface StarredRepositories {
  repositories: StarredRepository[];
  unavailableCount: number;
}

export function readNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = /<([^>]+)>;\s*rel="next"/u.exec(part.trim());
    if (!match?.[1]) continue;
    const url = new URL(match[1]);
    if (url.origin !== "https://api.github.com") {
      throw new GitHubRepositoryError(
        "invalid_response",
        "GitHub 分页链接无效"
      );
    }
    return url.toString();
  }
  return null;
}

/**
 * 星标列表的一项：带点星时间的格式是 { starred_at, repo }；万一 GitHub 回的是不带时间的
 * 普通格式（仓库本身），照样认出仓库，点星时间记成 null。
 */
/** 简况里哪一项 GitHub 没给就当没有；一项都没给就不带这一栏 */
export function starredAbout(repository: Record<string, unknown>): {
  about?: StarredAbout;
} {
  const text = (value: unknown): string | null =>
    typeof value === "string" && value ? value : null;
  const field = (value: unknown, key: string): unknown =>
    value && typeof value === "object"
      ? (value as Record<string, unknown>)[key]
      : null;
  const spdx = text(field(repository.license, "spdx_id"));
  const about: StarredAbout = {
    description: text(repository.description),
    language: text(repository.language),
    // GitHub 认不出的许可证写作 NOASSERTION，那不是给人看的名字
    license: spdx === "NOASSERTION" ? null : spdx,
    stars:
      typeof repository.stargazers_count === "number"
        ? repository.stargazers_count
        : 0,
    avatarUrl: text(field(repository.owner, "avatar_url")),
  };
  return Object.values(about).some(Boolean) ? { about } : {};
}

export function unwrapStarredItem(item: Record<string, unknown>): {
  repository: Record<string, unknown>;
  starredAt: string | null;
} {
  if (!item.repo || typeof item.repo !== "object") {
    return { repository: item, starredAt: null };
  }
  const starredAt =
    typeof item.starred_at === "string" &&
    !Number.isNaN(Date.parse(item.starred_at))
      ? new Date(item.starred_at).toISOString()
      : null;
  return { repository: item.repo as Record<string, unknown>, starredAt };
}

export function normalizeRepository(
  repository: Record<string, unknown>
): Omit<RepositorySnapshot, "readme"> {
  const owner = repository.owner as Record<string, unknown> | undefined;
  const license = repository.license as
    Record<string, unknown> | null | undefined;
  if (
    typeof repository.id !== "number" ||
    typeof repository.name !== "string" ||
    typeof repository.full_name !== "string" ||
    typeof repository.html_url !== "string" ||
    repository.private !== false ||
    typeof repository.stargazers_count !== "number" ||
    typeof repository.archived !== "boolean" ||
    typeof repository.updated_at !== "string" ||
    typeof owner?.login !== "string"
  ) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "GitHub 返回了无法识别的仓库信息"
    );
  }
  return {
    id: repository.id,
    owner: owner.login,
    name: repository.name,
    fullName: repository.full_name,
    canonicalUrl: repository.html_url,
    ownerAvatarUrl:
      typeof owner.avatar_url === "string" ? owner.avatar_url : null,
    description:
      typeof repository.description === "string"
        ? repository.description
        : null,
    topics: Array.isArray(repository.topics)
      ? repository.topics.filter(
          (topic): topic is string => typeof topic === "string"
        )
      : [],
    primaryLanguage:
      typeof repository.language === "string" ? repository.language : null,
    license:
      license &&
      typeof license.name === "string" &&
      typeof license.spdx_id === "string"
        ? { name: license.name, spdxId: license.spdx_id }
        : null,
    stars: repository.stargazers_count,
    archived: repository.archived,
    updatedAt: repository.updated_at,
  };
}
