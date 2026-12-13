// 分类的增、改、移动、停用、启用、删除
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
  automaticAppearance,
  categoryFromRow,
  ensureCategoryNameAvailable,
  fallbackCategoryId,
  getCategory,
  getEnabledCategory,
  getPendingSuggestion,
  insertCategorySuggestion,
  nextPosition,
  normalizeCategoryName,
  validAppearance,
} from "./category-records.ts";
import type { Catalog, Category, CategorySuggestion } from "./types.ts";

/** 分类：增、改、移动、停用、启用、删除，以及 AI 提的新分类建议 */
export function categoryMethods(database: DatabaseSync, userId: string) {
  return {
    listCategories: () =>
      database
        .prepare(
          `SELECT id, name, parent_id, position, enabled, color, icon, note FROM categories
            WHERE user_id = ? ORDER BY position, name`
        )
        .all(userId)
        .map(categoryFromRow),
    addCategory(name, parentId, appearance) {
      const normalizedName = normalizeCategoryName(name);
      ensureCategoryNameAvailable(database, userId, normalizedName);
      if (parentId) {
        const parent = getEnabledCategory(database, userId, parentId);
        if (!parent) throw new Error("上级分类不存在或已停用");
        if (parent.parentId) throw new Error("分类最多只能有两级");
      }
      const chosen = validAppearance({
        ...automaticAppearance(database, userId),
        ...appearance,
      });
      const id = `category-${randomUUID()}`;
      database
        .prepare(
          "INSERT INTO categories (user_id, id, name, parent_id, position, enabled, color, icon) VALUES (?, ?, ?, ?, ?, 1, ?, ?)"
        )
        .run(
          userId,
          id,
          normalizedName,
          parentId ?? null,
          nextPosition(database, userId),
          chosen.color,
          chosen.icon
        );
      return getCategory(database, userId, id) as Category;
    },
    setCategoryAppearance(id, appearance) {
      const chosen = validAppearance(appearance);
      const result = database
        .prepare(
          "UPDATE categories SET color = ?, icon = ? WHERE id = ? AND user_id = ?"
        )
        .run(chosen.color, chosen.icon, id, userId);
      if (result.changes !== 1) throw new Error("分类不存在");
      return getCategory(database, userId, id) as Category;
    },
    setCategoryNote(id, note) {
      const trimmed = note.trim();
      if (trimmed.length > maxCategoryNoteLength) {
        throw new Error(`分类说明最多 ${maxCategoryNoteLength} 字`);
      }
      const result = database
        .prepare("UPDATE categories SET note = ? WHERE id = ? AND user_id = ?")
        .run(trimmed, id, userId);
      if (result.changes !== 1) throw new Error("分类不存在");
      return getCategory(database, userId, id) as Category;
    },
    renameCategory(id, name) {
      const normalizedName = normalizeCategoryName(name);
      ensureCategoryNameAvailable(database, userId, normalizedName, id);
      const result = database
        .prepare("UPDATE categories SET name = ? WHERE id = ? AND user_id = ?")
        .run(normalizedName, id, userId);
      if (result.changes !== 1) throw new Error("分类不存在");
      return getCategory(database, userId, id) as Category;
    },
    moveCategory(id, direction) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      const operator = direction === "up" ? "<" : ">";
      const ordering = direction === "up" ? "DESC" : "ASC";
      const neighbor = database
        .prepare(
          `SELECT id, name, parent_id, position, enabled, color, icon, note
             FROM categories
            WHERE user_id = ? AND parent_id IS ? AND position ${operator} ?
            ORDER BY position ${ordering}
            LIMIT 1`
        )
        .get(userId, category.parentId, category.position) as unknown;
      if (!neighbor) return;
      const other = categoryFromRow(neighbor);
      database.exec("BEGIN IMMEDIATE");
      try {
        const setPosition = database.prepare(
          "UPDATE categories SET position = ? WHERE id = ? AND user_id = ?"
        );
        setPosition.run(-1, category.id, userId);
        setPosition.run(category.position, other.id, userId);
        setPosition.run(other.position, category.id, userId);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    disableCategory(id, migrateToId) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      if (!category.enabled) return;
      const enabledChildren = Number(
        database
          .prepare(
            "SELECT COUNT(*) AS value FROM categories WHERE user_id = ? AND parent_id = ? AND enabled = 1"
          )
          .get(userId, id)?.value ?? 0
      );
      if (enabledChildren > 0) {
        throw new Error("请先停用或迁移这个分类下的子分类");
      }
      const references = Number(
        database
          .prepare(
            "SELECT COUNT(*) AS value FROM collections WHERE user_id = ? AND category_id = ?"
          )
          .get(userId, id)?.value ?? 0
      );
      if (references > 0 && !migrateToId) {
        throw new Error("该分类正在使用，请先选择迁移目标");
      }
      if (migrateToId === id) throw new Error("迁移目标不能是当前分类");
      if (migrateToId && !getEnabledCategory(database, userId, migrateToId)) {
        throw new Error("迁移目标不存在或已停用");
      }
      database.exec("BEGIN IMMEDIATE");
      try {
        if (references > 0 && migrateToId) {
          database
            .prepare(
              "UPDATE collections SET category_id = ?, updated_at = ? WHERE user_id = ? AND category_id = ?"
            )
            .run(migrateToId, new Date().toISOString(), userId, id);
        }
        database
          .prepare(
            "UPDATE categories SET enabled = 0 WHERE id = ? AND user_id = ?"
          )
          .run(id, userId);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    enableCategory(id) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      if (category.enabled) return category;
      if (category.parentId) {
        const parent = getEnabledCategory(database, userId, category.parentId);
        if (!parent) {
          throw new Error("请先启用父分类");
        }
      }
      database
        .prepare(
          "UPDATE categories SET enabled = 1 WHERE id = ? AND user_id = ?"
        )
        .run(id, userId);
      return getCategory(database, userId, id) as Category;
    },
    deleteCategory(id) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      if (id === fallbackCategoryId) {
        throw new Error(
          "「其他」是兜底分类，删别的分类时收藏要往这里放，所以它不能删除"
        );
      }
      const children = Number(
        database
          .prepare(
            "SELECT COUNT(*) AS value FROM categories WHERE user_id = ? AND parent_id = ?"
          )
          .get(userId, id)?.value ?? 0
      );
      if (children > 0) {
        throw new Error("这个分类下面还有子分类，请先删除或移走子分类");
      }
      const fallback = getEnabledCategory(database, userId, fallbackCategoryId);
      if (!fallback) {
        throw new Error(
          "「其他」分类已停用，无处安放这些收藏；请先在设置页重新启用它"
        );
      }
      // 先把收藏挪走再删分类：收藏一条都不能丢
      database.exec("BEGIN IMMEDIATE");
      try {
        database
          .prepare(
            "UPDATE collections SET category_id = ?, updated_at = ? WHERE user_id = ? AND category_id = ?"
          )
          .run(fallback.id, new Date().toISOString(), userId, id);
        database
          .prepare("DELETE FROM categories WHERE user_id = ? AND id = ?")
          .run(userId, id);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    recordCategorySuggestion(name) {
      return insertCategorySuggestion(
        database,
        userId,
        name,
        new Date().toISOString()
      );
    },
    listCategorySuggestions: () =>
      database
        .prepare(
          "SELECT id, name FROM category_suggestions WHERE user_id = ? AND status = 'pending' ORDER BY created_at, id"
        )
        .all(userId)
        .map((row) => row as unknown as CategorySuggestion),
    adoptCategorySuggestion(id) {
      const suggestion = getPendingSuggestion(database, userId, id);
      if (!suggestion) throw new Error("分类建议不存在或已处理");
      database.exec("BEGIN IMMEDIATE");
      try {
        const normalizedName = normalizeCategoryName(suggestion.name);
        ensureCategoryNameAvailable(database, userId, normalizedName);
        const categoryId = `category-${randomUUID()}`;
        const appearance = automaticAppearance(database, userId);
        database
          .prepare(
            "INSERT INTO categories (user_id, id, name, parent_id, position, enabled, color, icon) VALUES (?, ?, ?, NULL, ?, 1, ?, ?)"
          )
          .run(
            userId,
            categoryId,
            normalizedName,
            nextPosition(database, userId),
            appearance.color,
            appearance.icon
          );
        database
          .prepare(
            "UPDATE category_suggestions SET status = 'adopted' WHERE id = ? AND user_id = ?"
          )
          .run(id, userId);
        database.exec("COMMIT");
        return getCategory(database, userId, categoryId) as Category;
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    ignoreCategorySuggestion(id) {
      const result = database
        .prepare(
          "UPDATE category_suggestions SET status = 'ignored' WHERE id = ? AND user_id = ? AND status = 'pending'"
        )
        .run(id, userId);
      if (result.changes !== 1) throw new Error("分类建议不存在或已处理");
    },
  } satisfies Partial<Catalog>;
}

const maxCategoryNoteLength = 200;
