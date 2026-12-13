// 分类的默认清单、颜色图标，和读写分类表的小工具
import { DatabaseSync } from "node:sqlite";

import {
  type Category,
  type CategoryAppearance,
  type CategoryColor,
  type CategoryIcon,
  type CategorySuggestion,
  categoryColors,
  categoryIcons,
} from "./types.ts";

/** 兜底分类：删掉别的分类时，里面的收藏往这里放，所以它自己不能被删。 */
export const fallbackCategoryId = "other";

// 每个默认分类带一套固定的颜色和图标
export const initialCategories: ReadonlyArray<
  readonly [id: string, name: string, appearance: CategoryAppearance]
> = [
  ["ai-tools", "AI 与智能工具", { color: "violet", icon: "sparkles" }],
  ["development", "开发与编程", { color: "blue", icon: "code" }],
  ["design", "设计与创作", { color: "pink", icon: "palette" }],
  ["content", "内容与媒体", { color: "orange", icon: "play" }],
  ["data", "数据与分析", { color: "cyan", icon: "chart" }],
  ["automation", "自动化与效率", { color: "emerald", icon: "bolt" }],
  ["operations", "运维与部署", { color: "slate", icon: "server" }],
  ["security", "安全与隐私", { color: "red", icon: "shield" }],
  ["learning", "学习与资源", { color: "amber", icon: "book" }],
  ["skills", "SKILL", { color: "indigo", icon: "puzzle" }],
  ["prompts", "提示词", { color: "teal", icon: "chat" }],
  // 「其他」是兜底分类，删别的分类时收藏往这里放，必须留在最后
  ["other", "其他", { color: "gray", icon: "folder" }],
];

// 升级老数据时按编号认，也按名字认：老用户自己建过同名分类（如 SKILL、提示词）时也能配上
export const defaultAppearanceById = new Map(
  initialCategories.map(([id, , appearance]) => [id, appearance])
);

export const defaultAppearanceByName = new Map(
  initialCategories.map(([, name, appearance]) => [name, appearance])
);

export function validAppearance(
  appearance: CategoryAppearance
): CategoryAppearance {
  if (!categoryColors.includes(appearance.color)) {
    throw new Error("颜色不在色板里");
  }
  if (!categoryIcons.includes(appearance.icon)) {
    throw new Error("图标不在图标集里");
  }
  return { color: appearance.color, icon: appearance.icon };
}

/** 自动配色：本人分类里用得最少的颜色，同样少时按色板顺序；图标用文件夹。 */
export function automaticAppearance(
  database: DatabaseSync,
  userId: string
): CategoryAppearance {
  const used = new Map<string, number>();
  for (const row of database
    .prepare(
      "SELECT color, COUNT(*) AS n FROM categories WHERE user_id = ? AND color IS NOT NULL GROUP BY color"
    )
    .all(userId) as Array<{ color: string; n: number }>) {
    used.set(row.color, Number(row.n));
  }
  const color = [...categoryColors].sort(
    (left, right) => (used.get(left) ?? 0) - (used.get(right) ?? 0)
  )[0] as CategoryColor;
  return { color, icon: "folder" };
}

export function nextPosition(database: DatabaseSync, userId: string): number {
  return Number(
    database
      .prepare(
        "SELECT COALESCE(MAX(position), -1) + 1 AS value FROM categories WHERE user_id = ?"
      )
      .get(userId)?.value ?? 0
  );
}

export function categoryFromRow(row: unknown): Category {
  const category = row as {
    id: string;
    name: string;
    parent_id: string | null;
    position: number;
    enabled: number;
    color: string;
    icon: string;
    note: string;
  };
  return {
    id: category.id,
    name: category.name,
    parentId: category.parent_id,
    position: category.position,
    enabled: category.enabled === 1,
    color: category.color as CategoryColor,
    icon: category.icon as CategoryIcon,
    note: category.note,
  };
}

export function getEnabledCategory(
  database: DatabaseSync,
  userId: string,
  categoryId: string
): Category | null {
  const row = database
    .prepare(
      "SELECT id, name, parent_id, position, enabled, color, icon, note FROM categories WHERE user_id = ? AND id = ? AND enabled = 1"
    )
    .get(userId, categoryId);
  return row ? categoryFromRow(row) : null;
}

export function getCategory(
  database: DatabaseSync,
  userId: string,
  id: string
): Category | null {
  const row = database
    .prepare(
      "SELECT id, name, parent_id, position, enabled, color, icon, note FROM categories WHERE user_id = ? AND id = ?"
    )
    .get(userId, id);
  return row ? categoryFromRow(row) : null;
}

export function normalizeCategoryName(name: string): string {
  const normalized = name.trim().replaceAll(/\s+/gu, " ");
  if (!normalized) throw new Error("分类名称不能为空");
  if (normalized.length > 30) throw new Error("分类名称不能超过 30 个字符");
  return normalized;
}

export function ensureCategoryNameAvailable(
  database: DatabaseSync,
  userId: string,
  name: string,
  excludingId?: string
): void {
  const row = excludingId
    ? database
        .prepare(
          "SELECT id FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE AND id <> ?"
        )
        .get(userId, name, excludingId)
    : database
        .prepare(
          "SELECT id FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE"
        )
        .get(userId, name);
  if (row) throw new Error("同名分类已存在");
}

export function insertCategorySuggestion(
  database: DatabaseSync,
  userId: string,
  name: string,
  createdAt: string
): CategorySuggestion {
  const normalizedName = normalizeCategoryName(name);
  const key = normalizedName.toLocaleLowerCase("zh-CN");
  database
    .prepare(
      `INSERT INTO category_suggestions (user_id, name, normalized_name, status, created_at)
       VALUES (?, ?, ?, 'pending', ?)
       ON CONFLICT(user_id, normalized_name) DO UPDATE SET
         status = CASE WHEN category_suggestions.status = 'pending' THEN 'pending' ELSE category_suggestions.status END`
    )
    .run(userId, normalizedName, key, createdAt);
  const row = database
    .prepare(
      "SELECT id, name FROM category_suggestions WHERE user_id = ? AND normalized_name = ?"
    )
    .get(userId, key);
  if (!row) throw new Error("分类建议保存失败");
  return row as unknown as CategorySuggestion;
}

export function getPendingSuggestion(
  database: DatabaseSync,
  userId: string,
  id: number
): CategorySuggestion | null {
  const row = database
    .prepare(
      "SELECT id, name FROM category_suggestions WHERE id = ? AND user_id = ? AND status = 'pending'"
    )
    .get(id, userId);
  return row ? (row as unknown as CategorySuggestion) : null;
}
