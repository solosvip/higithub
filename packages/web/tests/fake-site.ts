// 网站测试共用：一个真启动的网站，背后的 GitHub、AI、生图接口、向量接口都是假的；每个测试文件各开一个，互不影响
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import sharp from "sharp";

import {
  ImageGenerationError,
  type ImageGeneratorConfiguration,
} from "../../covers/index.ts";
import { GitHubRepositoryError } from "../../github/index.ts";
import type { Organization } from "../../organizer/index.ts";
import type { EmbeddingError } from "../../vectors/index.ts";
import { createWebServer } from "../index.ts";

export const temporaryDirectory = await mkdtemp(
  path.join(tmpdir(), "hotgithub-")
);
export const databasePath = path.join(temporaryDirectory, "hotgithub.sqlite");
export const exchangedCodes: string[] = [];
export const repositoryReads: Array<{ url: string; accessToken: string }> = [];

export const defaultStarredRepositories = () => [
  {
    id: 815_989_61,
    fullName: "openai/openai-node",
    canonicalUrl: "https://github.com/openai/openai-node",
  },
  {
    id: 900,
    fullName: "example/new-tool",
    canonicalUrl: "https://github.com/example/new-tool",
  },
  {
    id: 901,
    fullName: "example/failing-tool",
    canonicalUrl: "https://github.com/example/failing-tool",
  },
];

/** 假的 GitHub、AI 和生图接口：测试用这些开关改它们的表现，也从这里看它们被怎么调用 */
export const fake = {
  githubLogin: "owner",
  githubUserId: 42,
  githubUnavailable: false,
  organizationNumber: 0,
  // 假整理器最近一次拿到的分类（看分类说明有没有交给 AI）
  lastOrganizerCategories: [] as Array<{ id: string; note?: string }>,
  organizerFailing: false,
  // 假整理器这次多写、改写的几项
  organizerExtras: {} as Partial<Organization>,
  failingImportRepository: true,
  // 卡住整理，好在导入跑到一半时按下停止；不设时就是原来的即时返回
  organizerGate: null as Promise<void> | null,
  extraStarredRepositories: [] as Array<{
    id: number;
    fullName: string;
    canonicalUrl: string;
  }>,
  starredRepositories: defaultStarredRepositories(),
  // 设上时，own-cover-slow 开头的项目取封面会一直等到它放行
  projectCoverGate: null as Promise<void> | null,
  imageGate: null as Promise<void> | null,
  imageActive: 0,
  imageMaxActive: 0,
  // 向量接口这次要不要报错：按给它的那几段文字决定，不报错就返回 null
  embedderFailure: null as ((texts: string[]) => EmbeddingError | null) | null,
};

// 假星标列表里每个项目的点星时间：按编号算，每次都一样
export const fakeStarredAt = (id: number) =>
  new Date(Date.UTC(2020, 0, 1) + (id % 2000) * 86_400_000).toISOString();

// 记下网站向 GitHub 要了哪些项目的 README，好验证缓存
const readmeRequests: string[] = [];

// 项目自带封面：名字以 own-cover 开头的有，no-cover 开头的没有，broken-cover 开头的下载失败
export const projectCoverReads: Array<{
  repository: string;
  accessToken: string;
}> = [];

// 名字里带 readme-image 的项目 README 里有图；在这个名单里的项目查作者封面会失败（模拟登录过期）
export const readmeImageReads: string[] = [];

// 名字里带 repo-image 的项目仓库文件里有截图（README 里没有图）
export const repositoryImageReads: string[] = [];

export const brokenProjectCovers = new Set<string>();

// 在这个名单里的项目，取 README 图片会下载失败
export const brokenReadmeImages = new Set<string>();

export const projectCoverPng = await sharp({
  create: {
    width: 1280,
    height: 640,
    channels: 3,
    background: { r: 17, g: 119, b: 187 },
  },
})
  .png()
  .toBuffer();

// 假的生图接口：记下用了哪套配置、哪句提示词；模型叫 broken-model 时报服务商原话；设了闸门就等它放行
export const imageGenerations: Array<{
  configuration: ImageGeneratorConfiguration;
  prompt: string;
}> = [];

// 假的向量接口：记下用了哪套配置、给了哪些文字
export const embeddings: Array<{
  model: string;
  texts: string[];
  purpose: "document" | "query";
}> = [];

/** 说到幻灯片、PPT 的朝一个方向，别的各有一点偏差、都朝另一个方向 */
function fakeVector(text: string): Float32Array {
  const slides = /幻灯片|PPT/u.test(text) ? 2 : 0;
  const drift = [...text].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const values = [1, slides, (drift % 7) / 50];
  const length = Math.hypot(...values);
  return Float32Array.from(values, (value) => value / length);
}

const flakyAttempts = new Map<string, number>();
const coverCaseIds = new Map<string, number>();

export const coverCaseId = (name: string): number => {
  if (!coverCaseIds.has(name))
    coverCaseIds.set(name, 7_000 + coverCaseIds.size);
  return coverCaseIds.get(name) ?? 0;
};

export const serverOptions: Parameters<typeof createWebServer>[0] = {
  databasePath,
  backupDirectory: path.join(temporaryDirectory, "backups"),
  aiModelName: "test-model",
  authentication: {
    // 留空：整套用例跑的是“谁先登录谁是站主、默认开放注册”；指定站主账号的情况另起一个站点测
    allowedLogin: "",
    sessionSecret: "test-secret-that-is-long-enough-for-authentication",
    githubOAuth: {
      authorizationUrl(input) {
        const url = new URL("https://github.com/login/oauth/authorize");
        url.searchParams.set("state", input.state);
        url.searchParams.set("code_challenge", input.codeChallenge);
        url.searchParams.set("code_challenge_method", "S256");
        url.searchParams.set("redirect_uri", input.redirectUri);
        return url;
      },
      async exchangeCode(input) {
        if (fake.githubUnavailable) {
          throw new Error("GitHub unavailable");
        }
        exchangedCodes.push(input.code);
        return { accessToken: `token-${input.code}` };
      },
      async getUser() {
        return {
          id: fake.githubUserId,
          login: fake.githubLogin,
          name: "示例用户",
          avatarUrl: "https://avatars.githubusercontent.com/u/42?v=4",
        };
      },
    },
  },
  repositories: {
    async readProjectCover(repository, accessToken) {
      projectCoverReads.push({
        repository: `${repository.owner}/${repository.name}`,
        accessToken,
      });
      if (
        repository.name.startsWith("own-cover-slow") &&
        fake.projectCoverGate
      ) {
        await fake.projectCoverGate;
      }
      if (brokenProjectCovers.has(repository.name)) {
        throw new GitHubRepositoryError(
          "unauthorized",
          "GitHub 登录已失效，请重新登录"
        );
      }
      if (repository.name.startsWith("broken-cover")) {
        throw new GitHubRepositoryError(
          "network",
          "项目封面下载失败（图片服务器返回 404）"
        );
      }
      return repository.name.startsWith("own-cover")
        ? new Uint8Array(projectCoverPng)
        : null;
    },
    async readReadmeImage(repository) {
      readmeImageReads.push(`${repository.owner}/${repository.name}`);
      if (brokenReadmeImages.has(repository.name)) {
        throw new GitHubRepositoryError(
          "network",
          "README 图片下载失败（图片服务器返回 503）"
        );
      }
      return repository.name.includes("readme-image")
        ? new Uint8Array(projectCoverPng)
        : null;
    },
    async readRepositoryImage(repository) {
      repositoryImageReads.push(`${repository.owner}/${repository.name}`);
      return repository.name.includes("repo-image")
        ? new Uint8Array(projectCoverPng)
        : null;
    },
    async readRenderedReadme(repository) {
      readmeRequests.push(`${repository.owner}/${repository.name}`);
      if (repository.name.startsWith("readme-fail")) {
        throw new GitHubRepositoryError(
          "rate_limited",
          "GitHub 请求次数已达上限，请稍后重试"
        );
      }
      if (repository.name.startsWith("readme-missing")) return null;
      return `<p>README of ${repository.name}</p>`;
    },
    async isStarred(repository) {
      const fullName = `${repository.owner}/${repository.name}`;
      return [
        ...fake.starredRepositories,
        ...fake.extraStarredRepositories,
      ].some((item) => item.fullName === fullName);
    },
    async listStarred() {
      return {
        repositories: [
          ...fake.starredRepositories,
          ...fake.extraStarredRepositories,
        ].map((repository) => ({
          ...repository,
          starredAt: fakeStarredAt(repository.id),
        })),
        unavailableCount: 1,
      };
    },
    async read(url, accessToken) {
      repositoryReads.push({ url, accessToken });
      if (url.includes("failing-tool") && fake.failingImportRepository) {
        throw new Error("GitHub 暂时无法读取这个仓库");
      }
      if (url.includes("new-tool")) {
        return repositorySnapshot(900, "new-tool", "Go");
      }
      if (url.includes("failing-tool")) {
        return repositorySnapshot(901, "failing-tool", "Rust");
      }
      if (url.includes("concurrent-tool")) {
        return repositorySnapshot(902, "concurrent-tool", "TypeScript");
      }
      if (url.includes("error-tool")) {
        return repositorySnapshot(903, "error-tool", "Go");
      }
      if (url.includes("slow-tool")) {
        return repositorySnapshot(904, "slow-tool", "Rust");
      }
      if (url.includes("friend-only-tool")) {
        return repositorySnapshot(905, "friend-only-tool", "Go");
      }
      const coverCase =
        /\/example\/((?:own|no|broken)-cover-[a-z0-9-]+)$/u.exec(url)?.[1];
      if (coverCase) {
        return {
          ...repositorySnapshot(coverCaseId(coverCase), coverCase, "Go"),
          readmeIntroduction: coverCase.includes("intro")
            ? `${coverCase} 的 README 简介第一段\n\n第二段`
            : null,
        };
      }
      if (url.includes("starred-time-")) {
        const id = Number.parseInt(
          url.split("starred-time-").at(-1) ?? "0",
          10
        );
        return repositorySnapshot(id, `starred-time-${id}`, "Go");
      }
      if (url.includes("stop-tool-")) {
        const id = Number.parseInt(url.split("stop-tool-").at(-1) ?? "0", 10);
        return repositorySnapshot(id, `stop-tool-${id}`, "Go");
      }
      return {
        id: 815_989_61,
        owner: "openai",
        name: "openai-node",
        fullName: "openai/openai-node",
        canonicalUrl: "https://github.com/openai/openai-node",
        ownerAvatarUrl: "https://avatars.githubusercontent.com/u/14957082?v=4",
        description: "Official JavaScript library for the OpenAI API",
        topics: ["openai", "typescript"],
        primaryLanguage: "TypeScript",
        license: { name: "Apache License 2.0", spdxId: "Apache-2.0" },
        stars: 10_000,
        archived: false,
        updatedAt: "2026-07-20T12:00:00Z",
        readme: "# OpenAI Node",
      };
    },
  },
  coverRetryDelayMs: 1,
  vectorRetryDelayMs: 1,
  embedderFor:
    ({ model }) =>
    async (texts, purpose) => {
      embeddings.push({ model, texts, purpose });
      const failure = fake.embedderFailure?.(texts);
      if (failure) throw failure;
      return texts.map(fakeVector);
    },
  imageGeneratorFor: (configuration) => ({
    async generate(prompt) {
      imageGenerations.push({ configuration, prompt });
      fake.imageActive += 1;
      fake.imageMaxActive = Math.max(fake.imageMaxActive, fake.imageActive);
      try {
        if (fake.imageGate) await fake.imageGate;
        if (configuration.model === "broken-model") {
          throw new ImageGenerationError(
            "生图接口报错（HTTP 401）：令牌无效，请检查 API Key",
            false
          );
        }
        if (configuration.model === "always-flaky-model") {
          throw new ImageGenerationError(
            "生图接口报错（HTTP 503）：upstream overloaded",
            true
          );
        }
        if (configuration.model === "flaky-model") {
          const attempts = (flakyAttempts.get(prompt) ?? 0) + 1;
          flakyAttempts.set(prompt, attempts);
          if (attempts === 1) {
            throw new ImageGenerationError(
              "生图接口报错（HTTP 502）：upstream overloaded",
              true
            );
          }
        }
        return new Uint8Array(projectCoverPng);
      } finally {
        fake.imageActive -= 1;
      }
    },
  }),
  organizer: {
    async organize({ repository, categories }) {
      fake.lastOrganizerCategories = categories;
      if (fake.organizerGate) await fake.organizerGate;
      if (fake.organizerFailing) throw new Error("AI 服务暂时不可用");
      fake.organizationNumber += 1;
      if (repository.id === 902) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (repository.id === 904) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return {
        oneLine: `${repository.name === "openai-node" ? "用于调用 OpenAI API 的 TypeScript 工具包" : `自动整理 ${repository.name} 项目`} ${fake.organizationNumber}`,
        detailedSummary:
          "它为 Node.js 应用提供类型安全的 OpenAI API 调用能力。",
        capabilities: ["流式响应", "类型安全请求"],
        scenarios: ["构建 AI 应用", "接入结构化输出"],
        categoryId: "ai-tools",
        usageTags: ["AI 应用开发", "后端与 API"],
        techTags: ["TypeScript", "Node.js"],
        newCategorySuggestion: null,
        ...fake.organizerExtras,
      };
    },
    async pickTags() {
      fake.organizationNumber += 1;
      return { usageTags: ["开发工具"], suggestedTags: [] };
    },
  },
};

const server = createWebServer(serverOptions);

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await rm(temporaryDirectory, { force: true, recursive: true });
});

export function repositorySnapshot(id: number, name: string, language: string) {
  return {
    id,
    owner: "example",
    name,
    fullName: `example/${name}`,
    canonicalUrl: `https://github.com/example/${name}`,
    description: `${name} repository`,
    topics: ["automation"],
    primaryLanguage: language,
    license: { name: "MIT License", spdxId: "MIT" },
    stars: id,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: `# ${name}`,
  };
}

export function serverUrl(pathname: string): URL {
  const address = server.address();
  assert(address && typeof address !== "string");
  return new URL(pathname, `http://127.0.0.1:${address.port}`);
}

export function serverOrigin(): string {
  return serverUrl("/").origin;
}
