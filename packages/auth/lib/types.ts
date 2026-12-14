// 登录包对外的数据长什么样、有哪些方法

export interface GitHubOAuth {
  authorizationUrl(input: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
  }): URL;
  exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ accessToken: string }>;
  getUser(accessToken: string): Promise<{
    id: number;
    login: string;
    name: string | null;
    avatarUrl: string;
  }>;
}

export interface AuthenticationOptions {
  databasePath: string;
  /**
   * 部署时指定的站主 GitHub 登录名，可以留空。认证层自己不拿它拦人：
   * 谁能进来由上层的 authorizeLogin 决定；没接 authorizeLogin 时才退回到只放行这个账号
   * （留空就是谁也不放行）。
   */
  allowedLogin: string;
  sessionSecret: string;
  githubOAuth: GitHubOAuth;
  /**
   * 由上层决定这个 GitHub 账号能不能进来。认证层不认识用户表，
   * 所以准入规则（注册开关、已注册判断）留给上层，这里只负责建会话。
   */
  authorizeLogin?: (githubUser: {
    id: number;
    login: string;
    name: string | null;
    avatarUrl: string;
  }) => boolean;
  now?: () => number;
}

export interface AuthenticatedUser {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  accessToken: string;
}

export interface AiConfiguration {
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 生图接口配置：画封面用，每人一份，密钥和 AI 配置一样加密存放 */
export interface ImageConfiguration {
  baseUrl: string;
  model: string;
  apiKey: string;
  /** 同时生成几张 */
  concurrency: number;
  /** 额外塞进生图请求里的参数（比如 quality、resolution），没有就是空对象 */
  extraParameters: Record<string, unknown>;
}

/** 向量接口配置：搜索时找意思相近的用，选填，每人一份，密钥同样加密存放 */
export interface VectorConfiguration {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export type CompleteLoginResult =
  | { ok: true; sessionCookie: string; user: AuthenticatedUser }
  | {
      ok: false;
      reason: "invalid_state" | "github_unavailable" | "forbidden";
    };

export interface Authentication {
  beginLogin(redirectUri: string): URL;
  completeLogin(input: {
    code: string;
    state: string;
    redirectUri: string;
    secureCookie: boolean;
  }): Promise<CompleteLoginResult>;
  getUser(cookieHeader: string | undefined): AuthenticatedUser | null;
  /** 后台任务要用某个人的 GitHub 令牌；不传就取任意一个还有效的会话。 */
  getServiceUser(githubUserId?: number): AuthenticatedUser | null;
  getAiConfiguration(userId: string): AiConfiguration | null;
  saveAiConfiguration(
    userId: string,
    input: {
      baseUrl: string;
      model: string;
      apiKey?: string;
    }
  ): AiConfiguration;
  /** 单人版留下的那份 AI 配置归给站主，只在站主名下还没有配置时生效。 */
  claimLegacyAiConfiguration(userId: string): void;
  getImageConfiguration(userId: string): ImageConfiguration | null;
  /**
   * 密钥不填时沿用原来的；第一次配置必须填。同时生成数量只能是 1 到 8。
   * 额外参数是一段 JSON 对象文字，留空就是没有；不是对象、写了 model/prompt/n、太长都不收。
   */
  saveImageConfiguration(
    userId: string,
    input: {
      baseUrl: string;
      model: string;
      apiKey?: string;
      concurrency: number;
      extraParameters?: string;
    }
  ): ImageConfiguration;
  getVectorConfiguration(userId: string): VectorConfiguration | null;
  /** 密钥不填时沿用原来的；第一次配置必须填。 */
  saveVectorConfiguration(
    userId: string,
    input: { baseUrl: string; model: string; apiKey?: string }
  ): VectorConfiguration;
  logout(cookieHeader: string | undefined, secureCookie: boolean): string;
  close(): void;
}
