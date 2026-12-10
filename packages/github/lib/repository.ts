import { isPrivateHost, readmeImageUrls } from "./readme-images.ts";
import { extractReadmeIntroduction } from "./readme-introduction.ts";
import { repositoryImagePaths } from "./repository-images.ts";
import { prepareReadmeHtml } from "./readme.ts";

export type GitHubRepositoryErrorCode =
  | "invalid_url"
  | "unauthorized"
  | "rate_limited"
  | "not_found"
  | "network"
  | "invalid_response";

export class GitHubRepositoryError extends Error {
  readonly code: GitHubRepositoryErrorCode;

  constructor(code: GitHubRepositoryErrorCode, message: string) {
    super(message);
    this.name = "GitHubRepositoryError";
    this.code = code;
  }
}

export interface RepositoryAddress {
  owner: string;
  name: string;
  canonicalUrl: string;
}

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

export interface RepositoryReader {
  read(url: string, accessToken: string): Promise<RepositorySnapshot>;
  listStarred(accessToken: string): Promise<StarredRepositories>;
  /** 这个人现在在 GitHub 上是不是还给它点着星（只问这一个，不翻整个星标列表） */
  isStarred(
    repository: { owner: string; name: string },
    accessToken: string
  ): Promise<boolean>;
  /**
   * 项目当前的 README，取 GitHub 渲染好的 HTML，已经改成能直接放进网页的样子；
   * 项目没有 README 时返回 null。
   */
  readRenderedReadme(
    repository: { owner: string; name: string },
    accessToken: string
  ): Promise<string | null>;
  /**
   * 项目自己设置的社交预览图（仓库设置里的 Social preview），下载好的原图；
   * 项目没设置、GitHub 只是自动拼了一张的，返回 null。
   */
  readProjectCover(
    repository: { owner: string; name: string },
    accessToken: string
  ): Promise<Uint8Array | null>;
  /**
   * README 里的第一张图（跳过徽章、svg 图标和小图标），下载好的原图；
   * 下载下来不是图片就试下一张，最多试 3 张。没有 README 或没有能用的图返回 null，
   * 能用的图都下载不下来时报下载失败。
   */
  readReadmeImage(
    repository: { owner: string; name: string },
    accessToken: string
  ): Promise<Uint8Array | null>;
  /**
   * 仓库里第一张图：读一次仓库的文件列表，在常放截图的文件夹里挑（规则见 repository-images.ts），
   * 下载好的原图；下载下来不是图片就试下一张，最多试 3 张。空仓库、没有能用的图返回 null，
   * 能用的图都下载不下来时报下载失败。
   */
  readRepositoryImage(
    repository: { owner: string; name: string },
    accessToken: string
  ): Promise<Uint8Array | null>;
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

export function createGitHubRepositoryReader(input?: {
  fetch?: typeof fetch;
}): RepositoryReader {
  const fetchImplementation = input?.fetch ?? fetch;
  return {
    async isStarred(repository, accessToken) {
      const response = await fetchImplementation(
        `https://api.github.com/user/starred/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`,
        {
          headers: githubHeaders(accessToken),
          signal: AbortSignal.timeout(15_000),
        }
      ).catch(() => {
        throw new GitHubRepositoryError(
          "network",
          "连不上 GitHub，没法确认星标"
        );
      });
      // GitHub 的约定：点着星回 204，没点回 404
      if (response.status === 404) return false;
      ensureSuccessful(response);
      return true;
    },
    async listStarred(accessToken) {
      const repositories: StarredRepository[] = [];
      let unavailableCount = 0;
      let nextUrl: string | null =
        "https://api.github.com/user/starred?per_page=100&page=1";
      const visitedUrls = new Set<string>();
      try {
        while (nextUrl) {
          if (visitedUrls.has(nextUrl)) {
            throw new GitHubRepositoryError(
              "invalid_response",
              "GitHub Stars 分页发生循环，无法确认完整列表"
            );
          }
          visitedUrls.add(nextUrl);
          // 要这种格式，GitHub 才会在每一项外面包上点星时间：{ starred_at, repo }
          const response = await fetchImplementation(nextUrl, {
            headers: {
              ...githubHeaders(accessToken),
              accept: "application/vnd.github.star+json",
            },
            signal: AbortSignal.timeout(15_000),
          });
          ensureSuccessful(response);
          const items = (await response.json()) as unknown;
          if (!Array.isArray(items)) {
            throw new GitHubRepositoryError(
              "invalid_response",
              "GitHub 返回了无法识别的 Stars 列表"
            );
          }
          for (const item of items) {
            if (!item || typeof item !== "object") {
              unavailableCount += 1;
              continue;
            }
            const { repository, starredAt } = unwrapStarredItem(
              item as Record<string, unknown>
            );
            if (
              repository.private === false &&
              typeof repository.id === "number" &&
              typeof repository.full_name === "string" &&
              typeof repository.html_url === "string"
            ) {
              repositories.push({
                id: repository.id,
                fullName: repository.full_name,
                canonicalUrl: repository.html_url,
                starredAt,
                ...starredAbout(repository),
              });
            } else {
              unavailableCount += 1;
            }
          }
          nextUrl = readNextLink(response.headers.get("link"));
        }
        return { repositories, unavailableCount };
      } catch (error) {
        if (error instanceof GitHubRepositoryError) throw error;
        throw new GitHubRepositoryError(
          "network",
          "连接 GitHub 失败，请稍后重试"
        );
      }
    },
    async readRenderedReadme(repository, accessToken) {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/readme`;
      try {
        const response = await fetchImplementation(apiUrl, {
          headers: {
            ...githubHeaders(accessToken),
            accept: "application/vnd.github.html+json",
          },
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 404) return null;
        ensureSuccessful(response);
        return prepareReadmeHtml(await response.text(), repository);
      } catch (error) {
        if (error instanceof GitHubRepositoryError) throw error;
        throw new GitHubRepositoryError(
          "network",
          "连接 GitHub 失败，请稍后重试"
        );
      }
    },
    async readProjectCover(repository, accessToken) {
      try {
        const response = await fetchImplementation(
          "https://api.github.com/graphql",
          {
            method: "POST",
            headers: {
              ...githubHeaders(accessToken),
              "content-type": "application/json",
            },
            body: JSON.stringify({
              query: projectCoverQuery,
              variables: { owner: repository.owner, name: repository.name },
            }),
            signal: AbortSignal.timeout(15_000),
          }
        );
        ensureSuccessful(response);
        const imageUrl = readProjectCoverUrl(
          await response.json().catch(() => null)
        );
        return imageUrl
          ? await downloadImage(fetchImplementation, imageUrl, "项目封面")
          : null;
      } catch (error) {
        if (error instanceof GitHubRepositoryError) throw error;
        throw new GitHubRepositoryError(
          "network",
          "连接 GitHub 失败，请稍后重试"
        );
      }
    },
    async readReadmeImage(repository, accessToken) {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/readme`;
      let readme: string;
      try {
        const response = await fetchImplementation(apiUrl, {
          headers: {
            ...githubHeaders(accessToken),
            accept: "application/vnd.github.raw+json",
          },
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 404) return null;
        ensureSuccessful(response);
        readme = await response.text();
      } catch (error) {
        if (error instanceof GitHubRepositoryError) throw error;
        throw new GitHubRepositoryError(
          "network",
          "连接 GitHub 失败，请稍后重试"
        );
      }
      return downloadFirstImage(
        fetchImplementation,
        readmeImageUrls(readme, repository),
        "README 图片"
      );
    },
    async readRepositoryImage(repository, accessToken) {
      const repositoryPath = `${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
      let files: Array<{ path: string; size: number }>;
      try {
        // 默认分支的整棵文件列表，一次读完；特别大的仓库 GitHub 只给前面一部分，就在这部分里挑
        const response = await fetchImplementation(
          `https://api.github.com/repos/${repositoryPath}/git/trees/HEAD?recursive=1`,
          {
            headers: githubHeaders(accessToken),
            signal: AbortSignal.timeout(15_000),
          }
        );
        // 空仓库是 409，读不到分支是 404：都当作仓库里没有图
        if (response.status === 404 || response.status === 409) return null;
        ensureSuccessful(response);
        files = readTreeFiles(await response.json().catch(() => null));
      } catch (error) {
        if (error instanceof GitHubRepositoryError) throw error;
        throw new GitHubRepositoryError(
          "network",
          "连接 GitHub 失败，请稍后重试"
        );
      }
      return downloadFirstImage(
        fetchImplementation,
        repositoryImagePaths(files).map(
          (filePath) =>
            `https://raw.githubusercontent.com/${repositoryPath}/HEAD/${filePath
              .split("/")
              .map(encodeURIComponent)
              .join("/")}`
        ),
        "仓库里的图片"
      );
    },
    async read(url, accessToken) {
      const address = normalizeGitHubRepositoryUrl(url);
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(address.owner)}/${encodeURIComponent(address.name)}`;
      try {
        const repositoryResponse = await fetchImplementation(apiUrl, {
          headers: githubHeaders(accessToken),
          signal: AbortSignal.timeout(15_000),
        });
        ensureSuccessful(repositoryResponse);
        const repository = (await repositoryResponse.json()) as Record<
          string,
          unknown
        >;
        const snapshot = normalizeRepository(repository);

        const readmeResponse = await fetchImplementation(`${apiUrl}/readme`, {
          headers: {
            ...githubHeaders(accessToken),
            accept: "application/vnd.github.raw+json",
          },
          signal: AbortSignal.timeout(15_000),
        });
        if (readmeResponse.status === 404) {
          return { ...snapshot, readme: null, readmeIntroduction: null };
        }
        ensureSuccessful(readmeResponse);
        const readme = await readmeResponse.text();
        return {
          ...snapshot,
          readme,
          readmeIntroduction: extractReadmeIntroduction(readme),
        };
      } catch (error) {
        if (error instanceof GitHubRepositoryError) throw error;
        throw new GitHubRepositoryError(
          "network",
          "连接 GitHub 失败，请稍后重试"
        );
      }
    },
  };
}

// GitHub 只在 GraphQL 接口里说明「这张预览图是不是项目自己设置的」
const projectCoverQuery = `query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    usesCustomOpenGraphImage
    openGraphImageUrl
  }
}`;
// 和上传封面的上限一样
const maxImageBytes = 10 * 1024 * 1024;

/** 文件列表里的文件（不要文件夹），给挑图用 */
function readTreeFiles(body: unknown): Array<{ path: string; size: number }> {
  const tree = (body as { tree?: unknown } | null)?.tree;
  if (!Array.isArray(tree)) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "GitHub 返回了无法识别的文件列表"
    );
  }
  return tree.flatMap((entry: unknown) => {
    const { type, path, size } = (entry ?? {}) as Record<string, unknown>;
    return type === "blob" &&
      typeof path === "string" &&
      typeof size === "number"
      ? [{ path, size }]
      : [];
  });
}

/**
 * 按顺序下载，拿到第一张真是图片的就停，最多试 3 张；图片不在了（4xx）或下载下来不是图片就试下一张。
 * 一张都没拿到：有下载失败的报那个失败，否则返回 null。
 */
async function downloadFirstImage(
  fetchImplementation: typeof fetch,
  imageUrls: string[],
  what: string
): Promise<Uint8Array | null> {
  let failure: GitHubRepositoryError | null = null;
  for (const imageUrl of imageUrls.slice(0, 3)) {
    try {
      const image = await downloadImage(fetchImplementation, imageUrl, what, {
        missingIsEmpty: true,
      });
      if (image) return image;
    } catch (error) {
      if (!(error instanceof GitHubRepositoryError)) throw error;
      failure = error;
    }
  }
  if (failure) throw failure;
  return null;
}

/** 项目自己设置了预览图时返回图片地址，没设置时返回 null */
function readProjectCoverUrl(body: unknown): string | null {
  const { data, errors } = (body ?? {}) as {
    data?: { repository?: Record<string, unknown> | null };
    errors?: Array<{ type?: string }>;
  };
  const errorType = errors?.[0]?.type;
  if (errorType === "NOT_FOUND") {
    throw new GitHubRepositoryError("not_found", notFound);
  }
  if (errorType === "RATE_LIMITED") {
    throw new GitHubRepositoryError("rate_limited", rateLimited);
  }
  const repository = data?.repository;
  if (errors?.length || !repository) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "GitHub 返回了无法识别的封面信息"
    );
  }
  if (repository.usesCustomOpenGraphImage !== true) return null;
  const imageUrl = repository.openGraphImageUrl;
  if (
    typeof imageUrl !== "string" ||
    !URL.canParse(imageUrl) ||
    new URL(imageUrl).protocol !== "https:"
  ) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "项目封面的图片地址无效或不安全"
    );
  }
  return imageUrl;
}

/**
 * 下载一张图：图片放在别的服务器上，下载时不带用户的 GitHub 授权；边读边数，超过 10MB 就停。
 * 跳转自己一步步跟，每一步都查地址：只走 https、不进内网，最多跳 5 次。
 * 下载下来不是常见图片（比如其实是个网页、是 svg）、跳到不安全的地址返回 null；
 * missingIsEmpty 时，图片不在了（4xx）也返回 null；其余下载失败抛出带原因的错误。
 */
async function downloadImage(
  fetchImplementation: typeof fetch,
  imageUrl: string,
  what: string,
  options: { missingIsEmpty?: boolean } = {}
): Promise<Uint8Array | null> {
  let response: Response | null = null;
  let url = imageUrl;
  for (let hop = 0; hop <= 5; hop += 1) {
    try {
      response = await fetchImplementation(url, {
        headers: { "user-agent": "HiGitHub" },
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GitHubRepositoryError("network", `${what}下载失败，请稍后重试`);
    }
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) break;
    await response.body?.cancel();
    if (!URL.canParse(location, url)) return null;
    const next = new URL(location, url);
    if (next.protocol !== "https:" || isPrivateHost(next.hostname)) {
      return null;
    }
    url = next.href;
    response = null;
  }
  if (!response) return null;
  if (
    options.missingIsEmpty &&
    response.status >= 400 &&
    response.status < 500
  ) {
    return null;
  }
  if (!response.ok) {
    throw new GitHubRepositoryError(
      "network",
      `${what}下载失败（图片服务器返回 ${response.status}）`
    );
  }
  const contentType = response.headers.get("content-type")?.toLowerCase();
  if (
    contentType &&
    (!contentType.startsWith("image/") || contentType.includes("svg"))
  ) {
    await response.body?.cancel();
    return null;
  }
  const tooLarge = new GitHubRepositoryError(
    "invalid_response",
    `${what}超过 10MB，没有下载`
  );
  if (Number(response.headers.get("content-length")) > maxImageBytes) {
    throw tooLarge;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > maxImageBytes) throw tooLarge;
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof GitHubRepositoryError) throw error;
    throw new GitHubRepositoryError(
      "network",
      `${what}下载时断开了，请稍后重试`
    );
  }
  const image = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    image.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return looksLikeImage(image) ? image : null;
}

/** 看文件开头的几个字节认图片：PNG、JPEG、GIF、WebP、AVIF/HEIC */
function looksLikeImage(bytes: Uint8Array): boolean {
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.slice(start, end));
  return (
    (bytes[0] === 0x89 && ascii(1, 4) === "PNG") ||
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    ascii(0, 4) === "GIF8" ||
    (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") ||
    ascii(4, 8) === "ftyp"
  );
}

function readNextLink(linkHeader: string | null): string | null {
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
function starredAbout(repository: Record<string, unknown>): {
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

function unwrapStarredItem(item: Record<string, unknown>): {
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

function githubHeaders(accessToken: string): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${accessToken}`,
    "user-agent": "HiGitHub",
    "x-github-api-version": "2022-11-28",
  };
}

// REST 接口按状态码、GraphQL 接口按错误类型，报出来的是同一套话
const rateLimited = "GitHub 请求次数已达上限，请稍后重试";
const notFound = "仓库不存在、不是公开仓库或当前账号无法访问";

function ensureSuccessful(response: Response): void {
  if (response.ok) return;
  if (response.status === 401) {
    throw new GitHubRepositoryError(
      "unauthorized",
      "GitHub 登录已失效，请重新登录"
    );
  }
  if (response.status === 403 || response.status === 429) {
    throw new GitHubRepositoryError("rate_limited", rateLimited);
  }
  if (response.status === 404) {
    throw new GitHubRepositoryError("not_found", notFound);
  }
  throw new GitHubRepositoryError("network", "GitHub 暂时无法返回仓库信息");
}

function normalizeRepository(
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
