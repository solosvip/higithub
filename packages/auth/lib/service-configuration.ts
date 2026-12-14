// 每个人自己的三组接口配置（基础分析、生图、向量）：校验、加密存放、老库升级
import { DatabaseSync } from "node:sqlite";

import { decrypt, encrypt } from "./secrets.ts";
import type {
  AiConfiguration,
  Authentication,
  VectorConfiguration,
} from "./types.ts";

const LEGACY_AI_CONFIGURATION_USER = "__single_user__";

type PlainTable = "ai_configuration" | "vector_configuration";
type PlainConfiguration = AiConfiguration & VectorConfiguration;

/** 每个人自己的三组接口配置：密钥加密后存放 */
export function serviceConfigurationMethods(
  database: DatabaseSync,
  encryptionKey: Buffer,
  now: () => number
) {
  // 基础分析接口和向量接口填的是同样三样：地址、模型、密钥
  const read = (
    table: PlainTable,
    userId: string
  ): PlainConfiguration | null => {
    const row = database
      .prepare(
        `SELECT base_url, model, api_key_ciphertext FROM ${table} WHERE user_id = ?`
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
  };
  const save = (
    table: PlainTable,
    userId: string,
    input: { baseUrl: string; model: string; apiKey?: string }
  ): PlainConfiguration => {
    const baseUrl = input.baseUrl.trim();
    const model = input.model.trim();
    if (!baseUrl || !model) throw new Error("接口地址和模型不能为空");
    const existing = database
      .prepare(`SELECT api_key_ciphertext FROM ${table} WHERE user_id = ?`)
      .get(userId) as { api_key_ciphertext: string } | undefined;
    const apiKeyCiphertext = input.apiKey?.trim()
      ? encrypt(input.apiKey.trim(), encryptionKey)
      : existing?.api_key_ciphertext;
    if (!apiKeyCiphertext) throw new Error("首次配置必须填写 API 密钥");
    database
      .prepare(
        `INSERT INTO ${table} (
           user_id, base_url, model, api_key_ciphertext, updated_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           base_url = excluded.base_url,
           model = excluded.model,
           api_key_ciphertext = excluded.api_key_ciphertext,
           updated_at = excluded.updated_at`
      )
      .run(userId, baseUrl, model, apiKeyCiphertext, now());
    return { baseUrl, model, apiKey: decrypt(apiKeyCiphertext, encryptionKey) };
  };
  return {
    getAiConfiguration: (userId) => read("ai_configuration", userId),
    saveAiConfiguration: (userId, input) =>
      save("ai_configuration", userId, input),
    claimLegacyAiConfiguration(userId) {
      database
        .prepare(
          `UPDATE ai_configuration SET user_id = ?
            WHERE user_id = ?
              AND NOT EXISTS (SELECT 1 FROM ai_configuration WHERE user_id = ?)`
        )
        .run(userId, LEGACY_AI_CONFIGURATION_USER, userId);
    },
    getVectorConfiguration: (userId) => read("vector_configuration", userId),
    saveVectorConfiguration: (userId, input) =>
      save("vector_configuration", userId, input),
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
  } satisfies Partial<Authentication>;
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
export function ensureImageExtraParameters(database: DatabaseSync): void {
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
export function migrateAiConfigurationToPerUser(database: DatabaseSync): void {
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
