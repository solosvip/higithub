// 登录和会话：GitHub 授权、签发和核对会话、登出
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  SESSION_COOKIE,
  decrypt,
  encrypt,
  hash,
  readCookie,
  serializeSessionCookie,
} from "./secrets.ts";
import {
  ensureImageExtraParameters,
  migrateAiConfigurationToPerUser,
  serviceConfigurationMethods,
} from "./service-configuration.ts";
import type {
  AuthenticatedUser,
  Authentication,
  AuthenticationOptions,
} from "./types.ts";

const OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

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

    CREATE TABLE IF NOT EXISTS vector_configuration (
      user_id TEXT PRIMARY KEY,
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      api_key_ciphertext TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
  `);
  migrateAiConfigurationToPerUser(database);
  ensureImageExtraParameters(database);

  return {
    ...serviceConfigurationMethods(database, encryptionKey, now),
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

function removeExpiredRows(database: DatabaseSync, currentTime: number): void {
  database
    .prepare("DELETE FROM oauth_attempts WHERE expires_at < ?")
    .run(currentTime);
  database
    .prepare("DELETE FROM auth_sessions WHERE expires_at < ?")
    .run(currentTime);
}
