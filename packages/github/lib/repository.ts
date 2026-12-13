// 读 GitHub 仓库的入口：星标列表、仓库信息、README、封面图，各一个方法
import { normalizeGitHubRepositoryUrl } from "./address.ts";
import {
  GitHubRepositoryError,
  ensureSuccessful,
  githubHeaders,
} from "./api.ts";
import {
  downloadFirstImage,
  downloadImage,
  projectCoverQuery,
  readProjectCoverUrl,
  readTreeFiles,
} from "./image-download.ts";
import { readmeImageUrls } from "./readme-images.ts";
import { extractReadmeIntroduction } from "./readme-introduction.ts";
import { prepareReadmeHtml } from "./readme.ts";
import { repositoryImagePaths } from "./repository-images.ts";
import {
  type RepositorySnapshot,
  type StarredRepositories,
  type StarredRepository,
  normalizeRepository,
  readNextLink,
  starredAbout,
  unwrapStarredItem,
} from "./snapshot.ts";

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
