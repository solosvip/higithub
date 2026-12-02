import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SESSION_COOKIE = "hotgithub_session";
const LEGACY_AI_CONFIGURATION_USER = "__single_user__";
const OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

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
  logout(cookieHeader: string | undefined, secureCookie: boolean): string;
  close(): void;
}

export function openAuthentication(
  options: AuthenticationOptions
): Authentication {
  if (options.sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET 至少需要 32 个字符");
  }
  if (options.databasePath !== ":memory:") {
    mkdirSync(path.dirname(options.databasePath), { recursive: true });
  }

  const now = options.now ?? Date.now;
  const encryptionKey = createHash("sha256")
    .update(options.sessionSecret)
    .digest();
  const database = new DatabaseSync(options.databasePath, { timeout: 5_000 });
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  database.exec(`
    CREATE TABLE IF NOT EXISTS oauth_attempts (
      state_hash TEXT PRIMARY KEY,
      code_verifier TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS auth_sessions (
      session_hash TEXT PRIMARY KEY,
      github_user_id INTEGER NOT NULL,
      github_login TEXT NOT NULL,
      display_name TEXT,
      avatar_url TEXT NOT NULL,
      access_token_ciphertext TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS ai_configuration (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      api_key_ciphertext TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS image_configuration (
      user_id TEXT PRIMARY KEY,
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      api_key_ciphertext TEXT NOT NULL,
      concurrency INTEGER NOT NULL,
      extra_parameters TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    ) STRICT;
  `);
  migrateAiConfigurationToPerUser(database);
  ensureImageExtraParameters(database);

  return {
    beginLogin(redirectUri) {
      removeExpiredRows(database, now());
      const state = randomBytes(32).toString("base64url");
      const codeVerifier = randomBytes(32).toString("base64url");
      const codeChallenge = createHash("sha256")
        .update(codeVerifier)
        .digest("base64url");
      database
        .prepare(
          "INSERT INTO oauth_attempts (state_hash, code_verifier, expires_at) VALUES (?, ?, ?)"
        )
        .run(hash(state), codeVerifier, now() + OAUTH_ATTEMPT_TTL_MS);
      return options.githubOAuth.authorizationUrl({
        state,
        codeChallenge,
        redirectUri,
      });
    },

    async completeLogin(input) {
      const attempt = database
        .prepare(
          "DELETE FROM oauth_attempts WHERE state_hash = ? AND expires_at >= ? RETURNING code_verifier"
        )
        .get(hash(input.state), now()) as { code_verifier: string } | undefined;
      if (!attempt) {
        return { ok: false, reason: "invalid_state" };
      }

      try {
        const token = await options.githubOAuth.exchangeCode({
          code: input.code,
          codeVerifier: attempt.code_verifier,
          redirectUri: input.redirectUri,
        });
        const githubUser = await options.githubOAuth.getUser(token.accessToken);
        const allowed = options.authorizeLogin
          ? options.authorizeLogin(githubUser)
          : githubUser.login.toLocaleLowerCase("en-US") ===
            options.allowedLogin.trim().toLocaleLowerCase("en-US");
        if (!allowed) return { ok: false, reason: "forbidden" };

        const rawSession = randomBytes(32).toString("base64url");
        const user: AuthenticatedUser = {
          id: githubUser.id,
          login: githubUser.login,
          name: githubUser.name,
          avatarUrl: githubUser.avatarUrl,
          accessToken: token.accessToken,
        };
        database
          .prepare(
            `INSERT INTO auth_sessions (
              session_hash, github_user_id, github_login, display_name,
              avatar_url, access_token_ciphertext, created_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            hash(rawSession),
            user.id,
            user.login,
            user.name,
            user.avatarUrl,
            encrypt(user.accessToken, encryptionKey),
            now(),
            now() + SESSION_TTL_MS
          );
        return {
          ok: true,
          sessionCookie: serializeSessionCookie(
            rawSession,
            input.secureCookie,
            SESSION_TTL_MS
          ),
          user,
        };
      } catch {
        return { ok: false, reason: "github_unavailable" };
      }
    },

    getUser(cookieHeader) {
      const rawSession = readCookie(cookieHeader, SESSION_COOKIE);
      if (!rawSession) return null;
      const row = database
        .prepare(
          `SELECT github_user_id, github_login, display_name, avatar_url,
                  access_token_ciphertext
             FROM auth_sessions
            WHERE session_hash = ? AND expires_at >= ?`
        )
        .get(hash(rawSession), now()) as
        | {
            github_user_id: number;
            github_login: string;
            display_name: string | null;
            avatar_url: string;
            access_token_ciphertext: string;
          }
        | undefined;
      if (!row) return null;
      try {
        return {
          id: row.github_user_id,
          login: row.github_login,
          name: row.display_name,
          avatarUrl: row.avatar_url,
          accessToken: decrypt(row.access_token_ciphertext, encryptionKey),
        };
      } catch {
        return null;
      }
    },

    getServiceUser(githubUserId) {
      const rows = database
        .prepare(
          `SELECT github_user_id, github_login, display_name, avatar_url,
                  access_token_ciphertext
             FROM auth_sessions
            WHERE expires_at >= ?
              AND (? IS NULL OR github_user_id = ?)
            ORDER BY created_at DESC`
        )
        .all(
          now(),
          githubUserId ?? null,
          githubUserId ?? null
        ) as unknown as Array<{
        github_user_id: number;
        github_login: string;
        display_name: string | null;
        avatar_url: string;
        access_token_ciphertext: string;
      }>;
      for (const row of rows) {
        try {
          return {
            id: row.github_user_id,
            login: row.github_login,
            name: row.display_name,
            avatarUrl: row.avatar_url,
            accessToken: decrypt(row.access_token_ciphertext, encryptionKey),
          };
        } catch {
          // 密钥轮换后跳过无法解密的旧会话，继续寻找有效会话。
        }
      }
      return null;
    },

    getAiConfiguration(userId) {
      const row = database
        .prepare(
          "SELECT base_url, model, api_key_ciphertext FROM ai_configuration WHERE user_id = ?"
        )
        .get(userId) as
        | { base_url: string; model: string; api_key_ciphertext: string }
        | undefined;
      if (!row) return null;
      try {
        return {
          baseUrl: row.base_url,
          model: row.model,
          apiKey: decrypt(row.api_key_ciphertext, encryptionKey),
        };
      } catch {
        return null;
      }
    },

    claimLegacyAiConfiguration(userId) {
      database
        .prepare(
          `UPDATE ai_configuration SET user_id = ?
            WHERE user_id = ?
              AND NOT EXISTS (SELECT 1 FROM ai_configuration WHERE user_id = ?)`
        )
        .run(userId, LEGACY_AI_CONFIGURATION_USER, userId);
    },

    saveAiConfiguration(userId, input) {
      const baseUrl = input.baseUrl.trim();
      const model = input.model.trim();
      if (!baseUrl || !model) throw new Error("接口地址和模型不能为空");
      const existing = database
        .prepare(
          "SELECT api_key_ciphertext FROM ai_configuration WHERE user_id = ?"
        )
        .get(userId) as { api_key_ciphertext: string } | undefined;
      const apiKeyCiphertext = input.apiKey?.trim()
        ? encrypt(input.apiKey.trim(), encryptionKey)
        : existing?.api_key_ciphertext;
      if (!apiKeyCiphertext) throw new Error("首次配置必须填写 API 密钥");
      database
        .prepare(
          `INSERT INTO ai_configuration (
             user_id, base_url, model, api_key_ciphertext, updated_at
           ) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             base_url = excluded.base_url,
             model = excluded.model,
             api_key_ciphertext = excluded.api_key_ciphertext,
             updated_at = excluded.updated_at`
        )
        .run(userId, baseUrl, model, apiKeyCiphertext, now());
      return {
        baseUrl,
        model,
        apiKey: decrypt(apiKeyCiphertext, encryptionKey),
      };
    },

    getImageConfiguration(userId) {
      const row = database
        .prepare(
          "SELECT base_url, model, api_key_ciphertext, concurrency, extra_parameters FROM image_configuration WHERE user_id = ?"
        )
        .get(userId) as
        | {
            base_url: string;
            model: string;
            api_key_ciphertext: string;
            concurrency: number;
            extra_parameters: string;
          }
        | undefined;
      if (!row) return null;
      try {
        return {
          baseUrl: row.base_url,
          model: row.model,
          apiKey: decrypt(row.api_key_ciphertext, encryptionKey),
          concurrency: row.concurrency,
          extraParameters: storedExtraParameters(row.extra_parameters),
        };
      } catch {
        return null;
      }
    },

    saveImageConfiguration(userId, input) {
      const baseUrl = input.baseUrl.trim();
      const model = input.model.trim();
      if (!baseUrl || !model) throw new Error("接口地址和模型不能为空");
      if (
        !Number.isInteger(input.concurrency) ||
        input.concurrency < 1 ||
        input.concurrency > 8
      ) {
        throw new Error("同时生成的数量要在 1 到 8 之间");
      }
      const extra = parseExtraParameters(input.extraParameters ?? "");
      const existing = database
        .prepare(
          "SELECT api_key_ciphertext FROM image_configuration WHERE user_id = ?"
        )
        .get(userId) as { api_key_ciphertext: string } | undefined;
      const apiKeyCiphertext = input.apiKey?.trim()
        ? encrypt(input.apiKey.trim(), encryptionKey)
        : existing?.api_key_ciphertext;
      if (!apiKeyCiphertext) throw new Error("首次配置必须填写 API 密钥");
      database
        .prepare(
          `INSERT INTO image_configuration (
             user_id, base_url, model, api_key_ciphertext, concurrency, extra_parameters, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             base_url = excluded.base_url,
             model = excluded.model,
             api_key_ciphertext = excluded.api_key_ciphertext,
             concurrency = excluded.concurrency,
             extra_parameters = excluded.extra_parameters,
             updated_at = excluded.updated_at`
        )
        .run(
          userId,
          baseUrl,
          model,
          apiKeyCiphertext,
          input.concurrency,
          extra.text,
          now()
        );
      return {
        baseUrl,
        model,
        apiKey: decrypt(apiKeyCiphertext, encryptionKey),
        concurrency: input.concurrency,
        extraParameters: extra.value,
      };
    },

    logout(cookieHeader, secureCookie) {
      const rawSession = readCookie(cookieHeader, SESSION_COOKIE);
      if (rawSession) {
        database
          .prepare("DELETE FROM auth_sessions WHERE session_hash = ?")
          .run(hash(rawSession));
      }
      return serializeSessionCookie("", secureCookie, 0);
    },

    close() {
      database.close();
    },
  };
}

export function createGitHubOAuthClient(input: {
  clientId: string;
  clientSecret: string;
}): GitHubOAuth {
  return {
    authorizationUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", input.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", "read:user");
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url;
    },

    async exchangeCode({ code, codeVerifier, redirectUri }) {
      const response = await fetch(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            client_id: input.clientId,
            client_secret: input.clientSecret,
            code,
            code_verifier: codeVerifier,
            redirect_uri: redirectUri,
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      const body = (await response.json()) as {
        access_token?: string;
        error?: string;
      };
      if (!response.ok || !body.access_token || body.error) {
        throw new Error("GitHub OAuth 换取令牌失败");
      }
      return { accessToken: body.access_token };
    },

    async getUser(accessToken) {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${accessToken}`,
          "user-agent": "HiGitHub",
          "x-github-api-version": "2022-11-28",
        },
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json()) as {
        id?: number;
        login?: string;
        name?: string | null;
        avatar_url?: string;
      };
      if (
        !response.ok ||
        typeof body.id !== "number" ||
        !body.login ||
        !body.avatar_url
      ) {
        throw new Error("GitHub 用户校验失败");
      }
      return {
        id: body.id,
        login: body.login,
        name: body.name ?? null,
        avatarUrl: body.avatar_url,
      };
    },
  };
}

function removeExpiredRows(database: DatabaseSync, currentTime: number): void {
  database
    .prepare("DELETE FROM oauth_attempts WHERE expires_at < ?")
    .run(currentTime);
  database
    .prepare("DELETE FROM auth_sessions WHERE expires_at < ?")
    .run(currentTime);
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

function encrypt(value: string, key: Buffer): string {
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, initializationVector);
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([
    initializationVector,
    cipher.getAuthTag(),
    ciphertext,
  ]).toString("base64url");
}

function decrypt(value: string, key: Buffer): string {
  const bytes = Buffer.from(value, "base64url");
  const initializationVector = bytes.subarray(0, 12);
  const authenticationTag = bytes.subarray(12, 28);
  const ciphertext = bytes.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, initializationVector);
  decipher.setAuthTag(authenticationTag);
  return (
    decipher.update(ciphertext, undefined, "utf8") + decipher.final("utf8")
  );
}

function readCookie(
  cookieHeader: string | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader) return null;
  for (const item of cookieHeader.split(";")) {
    const [name, ...valueParts] = item.trim().split("=");
    if (name === cookieName) return valueParts.join("=");
  }
  return null;
}

function serializeSessionCookie(
  value: string,
  secure: boolean,
  lifetimeMs: number
): string {
  const attributes = [
    `${SESSION_COOKIE}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${Math.floor(lifetimeMs / 1_000)}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

const maxExtraParametersLength = 2_000;
// 这三样由上面的设置和程序决定：模型、提示词、张数（封面只取一张）
const reservedExtraParameters = ["model", "prompt", "n"];

/**
 * 使用者在设置里写的「额外参数」：留空就是没有；否则必须是一个 JSON 对象，
 * 存的是去掉多余空白、规整后的 JSON 文字。
 */
function parseExtraParameters(input: string): {
  text: string;
  value: Record<string, unknown>;
} {
  const raw = input.trim();
  if (!raw) return { text: "", value: {} };
  if (raw.length > maxExtraParametersLength) {
    throw new Error(`额外参数最多 ${maxExtraParametersLength} 个字符`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      '额外参数要写成 JSON，例如 {"resolution":"1k","quality":"high"}'
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("额外参数必须是一个 JSON 对象（用大括号括起来）");
  }
  const value = parsed as Record<string, unknown>;
  if (reservedExtraParameters.some((key) => key in value)) {
    throw new Error(
      `额外参数里不能写 ${reservedExtraParameters.join("、")}，它们由上面的设置和程序决定`
    );
  }
  return Object.keys(value).length === 0
    ? { text: "", value: {} }
    : { text: JSON.stringify(value), value };
}

/** 库里存的是已经检查过的 JSON 文字；万一读不出来，当作没有，不让生图整个失败 */
function storedExtraParameters(text: string): Record<string, unknown> {
  try {
    return parseExtraParameters(text).value;
  } catch {
    return {};
  }
}

// 老库的生图配置没有「额外参数」这一列：补上，原来的配置当作没有额外参数
function ensureImageExtraParameters(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(image_configuration)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "extra_parameters")) {
    database.exec(
      "ALTER TABLE image_configuration ADD COLUMN extra_parameters TEXT NOT NULL DEFAULT ''"
    );
  }
}

/**
 * 单人版的 AI 配置整张表只有一行（id = 1）。多用户后每人一份，
 * 主键要换成用户，SQLite 改不了主键，只能重建表把那一行搬成"待认领"。
 */
function migrateAiConfigurationToPerUser(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(ai_configuration)")
    .all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "user_id")) return;
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
      CREATE TABLE ai_configuration_per_user (
        user_id TEXT PRIMARY KEY,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        api_key_ciphertext TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `);
    database
      .prepare(
        `INSERT INTO ai_configuration_per_user (user_id, base_url, model, api_key_ciphertext, updated_at)
           SELECT ?, base_url, model, api_key_ciphertext, updated_at FROM ai_configuration WHERE id = 1`
      )
      .run(LEGACY_AI_CONFIGURATION_USER);
    database.exec(`
      DROP TABLE ai_configuration;
      ALTER TABLE ai_configuration_per_user RENAME TO ai_configuration;
    `);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}
