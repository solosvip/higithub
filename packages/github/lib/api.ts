// 和 GitHub 接口打交道的公共部分：请求头、出错时报哪一种错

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

export function githubHeaders(accessToken: string): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${accessToken}`,
    "user-agent": "HiGitHub",
    "x-github-api-version": "2022-11-28",
  };
}

// REST 接口按状态码、GraphQL 接口按错误类型，报出来的是同一套话
export const rateLimited = "GitHub 请求次数已达上限，请稍后重试";

export const notFound = "仓库不存在、不是公开仓库或当前账号无法访问";

export function ensureSuccessful(response: Response): void {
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
