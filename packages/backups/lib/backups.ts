import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, backup } from "node:sqlite";

import { catalogSchemaVersion } from "../../catalog/index.ts";

export interface BackupResult {
  ok: boolean;
  backupPath: string;
  error: string | null;
}

export interface BackupManager {
  runDailyBackup(): Promise<BackupResult>;
  cleanExpiredBackups(): Promise<string[]>;
  getLatestBackup(): BackupResult | null;
}

export function openBackupManager(options: {
  databasePath: string;
  backupDirectory: string;
  retentionDays?: number;
  timeZone?: string;
  now?: () => Date;
}): BackupManager {
  const now = options.now ?? (() => new Date());
  const retentionDays = options.retentionDays ?? 30;
  const dateFormatter = backupDateFormatter(options.timeZone ?? "UTC");
  let lastAttempt: BackupResult | null = null;
  mkdirSync(options.backupDirectory, { recursive: true });

  return {
    async runDailyBackup() {
      const date = dateFormatter.format(now());
      const backupPath = path.join(
        options.backupDirectory,
        `hotgithub-${date}.sqlite`
      );
      if (isValidBackup(backupPath)) {
        await this.cleanExpiredBackups();
        lastAttempt = { ok: true, backupPath, error: null };
        return lastAttempt;
      }
      const temporaryPath = `${backupPath}.${process.pid}.tmp`;
      try {
        rmSync(temporaryPath, { force: true });
        const database = new DatabaseSync(options.databasePath, {
          readOnly: true,
        });
        try {
          await backup(database, temporaryPath);
        } finally {
          database.close();
        }
        const verification = verifyBackup(temporaryPath);
        if (!verification.ok) {
          throw new Error(`备份完整性检查失败：${verification.integrity}`);
        }
        renameSync(temporaryPath, backupPath);
        await this.cleanExpiredBackups();
        console.log(`HiGitHub 备份完成：${backupPath}`);
        lastAttempt = { ok: true, backupPath, error: null };
        return lastAttempt;
      } catch (error) {
        rmSync(temporaryPath, { force: true });
        const message = error instanceof Error ? error.message : "未知错误";
        console.error(`HiGitHub 备份失败：${message}`);
        lastAttempt = { ok: false, backupPath, error: message };
        return lastAttempt;
      }
    },
    async cleanExpiredBackups() {
      const cutoff = new Date(now());
      cutoff.setUTCDate(cutoff.getUTCDate() - retentionDays);
      const removed: string[] = [];
      for (const name of readdirSync(options.backupDirectory)) {
        const match = /^hotgithub-(\d{4}-\d{2}-\d{2})\.sqlite$/u.exec(name);
        if (!match?.[1]) continue;
        const backupDate = new Date(`${match[1]}T00:00:00Z`);
        if (Number.isNaN(backupDate.getTime()) || backupDate >= cutoff)
          continue;
        const target = path.join(options.backupDirectory, name);
        rmSync(target);
        removed.push(target);
      }
      return removed.sort();
    },
    getLatestBackup() {
      if (lastAttempt && !lastAttempt.ok) return lastAttempt;
      const latestName = readdirSync(options.backupDirectory)
        .filter((name) => /^hotgithub-\d{4}-\d{2}-\d{2}\.sqlite$/u.test(name))
        .sort()
        .at(-1);
      if (!latestName) return null;
      const backupPath = path.join(options.backupDirectory, latestName);
      const verification = verifyBackup(backupPath);
      return {
        ok: verification.ok,
        backupPath,
        error: verification.ok ? null : verification.integrity,
      };
    },
  };
}

export function verifyBackup(backupPath: string): {
  ok: boolean;
  integrity: string;
} {
  try {
    if (!statSync(backupPath).isFile()) {
      return { ok: false, integrity: "不是文件" };
    }
    const database = new DatabaseSync(backupPath, { readOnly: true });
    try {
      const row = database.prepare("PRAGMA integrity_check").get() as
        { integrity_check?: string } | undefined;
      const integrity = row?.integrity_check ?? "没有检查结果";
      if (integrity !== "ok") return { ok: false, integrity };
      const requiredTables = [
        "app_metadata",
        "ai_configuration",
        "users",
        "categories",
        "collections",
        "usage_tags",
        "pending_tags",
        "covers",
        "cover_tasks",
        "cover_prompts",
        "import_tasks",
        "import_items",
      ];
      const tableExists = database.prepare(
        "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?"
      );
      const missingTables = requiredTables.filter(
        (table) => !tableExists.get(table)
      );
      const problems = missingTables.map((table) => `缺少业务表：${table}`);
      if (!missingTables.includes("app_metadata")) {
        try {
          const schemaVersion = database
            .prepare(
              "SELECT value FROM app_metadata WHERE key = 'schema_version'"
            )
            .get() as { value?: string } | undefined;
          if (schemaVersion?.value !== catalogSchemaVersion) {
            problems.push(
              `schema_version 不匹配：${schemaVersion?.value ?? "缺失"}`
            );
          }
        } catch {
          problems.push("无法读取 app_metadata 中的 schema_version");
        }
      }
      if (!missingTables.includes("collections")) {
        const uniqueRepositoryIndex = database
          .prepare(
            "SELECT 1 AS ok FROM pragma_index_list('collections') WHERE [unique] = 1"
          )
          .get();
        if (!uniqueRepositoryIndex) {
          problems.push("collections 缺少唯一索引");
        }
      }
      return problems.length
        ? { ok: false, integrity: problems.join("\n") }
        : { ok: true, integrity };
    } finally {
      database.close();
    }
  } catch (error) {
    return {
      ok: false,
      integrity: error instanceof Error ? error.message : "无法打开备份",
    };
  }
}

function isValidBackup(backupPath: string): boolean {
  try {
    return verifyBackup(backupPath).ok;
  } catch {
    return false;
  }
}

function backupDateFormatter(timeZone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    throw new Error("备份时区无效，请检查 TZ 配置");
  }
}
