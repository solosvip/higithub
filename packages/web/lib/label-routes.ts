// 设置里的「分类」和「标签」
import type { CategoryColor, CategoryIcon } from "../../catalog/index.ts";
import { libraryLocation } from "./category-tree.ts";
import { readForm, sendHtml } from "./http.ts";
import type { RequestContext } from "./request-context.ts";

/** 设置里的「分类」和「标签」；不归它管的返回 false */
export async function labelRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    response,
    pathname,
    renderLogin,
    user,
    catalog,
    homePage,
    settingsChanged,
    settingsRefused,
  } = context;

  if (
    request.method === "POST" &&
    pathname.startsWith("/settings/categories/")
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    try {
      if (pathname === "/settings/categories/add") {
        // 颜色留空＝自动；取值是否在色板、图标集里由收藏数据模块把关
        const color = form.get("color") as CategoryColor | null;
        const icon = form.get("icon") as CategoryIcon | null;
        catalog().addCategory(
          form.get("name") ?? "",
          form.get("parentId")?.trim() || undefined,
          { ...(color ? { color } : {}), ...(icon ? { icon } : {}) }
        );
      } else if (pathname === "/settings/categories/appearance") {
        catalog().setCategoryAppearance(form.get("categoryId") ?? "", {
          color: (form.get("color") ?? "") as CategoryColor,
          icon: (form.get("icon") ?? "") as CategoryIcon,
        });
      } else if (pathname === "/settings/categories/note") {
        catalog().setCategoryNote(
          form.get("categoryId") ?? "",
          form.get("note") ?? ""
        );
      } else if (pathname === "/settings/categories/rename") {
        catalog().renameCategory(
          form.get("categoryId") ?? "",
          form.get("name") ?? ""
        );
      } else if (pathname === "/settings/categories/move") {
        const direction = form.get("direction");
        if (direction !== "up" && direction !== "down") {
          throw new Error("排序方向无效");
        }
        catalog().moveCategory(form.get("categoryId") ?? "", direction);
      } else if (pathname === "/settings/categories/disable") {
        const migration = form.get("migrateToId")?.trim();
        catalog().disableCategory(
          form.get("categoryId") ?? "",
          migration || undefined
        );
      } else if (pathname === "/settings/categories/enable") {
        catalog().enableCategory(form.get("categoryId") ?? "");
      } else if (pathname === "/settings/categories/delete") {
        catalog().deleteCategory(form.get("categoryId") ?? "");
      } else if (pathname === "/settings/categories/suggestions/adopt") {
        catalog().adoptCategorySuggestion(
          Number.parseInt(form.get("suggestionId") ?? "", 10)
        );
      } else if (pathname === "/settings/categories/suggestions/ignore") {
        catalog().ignoreCategorySuggestion(
          Number.parseInt(form.get("suggestionId") ?? "", 10)
        );
      } else {
        throw new Error("分类操作不存在");
      }
      // 侧栏行内操作回到操作前那个筛选状态，其余回设置页的分类。
      // 只按白名单重建查询串，路径写死为 "/"，不存在任意跳转
      if (form.get("returnTo") === "/") {
        response.writeHead(303, {
          location: libraryLocation(
            form.get("returnQuery") ?? "",
            pathname === "/settings/categories/delete"
              ? (form.get("categoryId") ?? "")
              : ""
          ),
        });
        response.end();
        return true;
      }
      settingsChanged("categories");
    } catch (error) {
      const message = error instanceof Error ? error.message : "分类操作失败";
      if (form.get("returnTo") === "/") {
        sendHtml(response, 400, homePage(user, message));
        return true;
      }
      settingsRefused(400, message);
    }
    return true;
  }

  // 标签表和待收标签：每人一份，只动自己的
  if (request.method === "POST" && pathname.startsWith("/settings/tags/")) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    const extra: Record<string, unknown> = {};
    try {
      const name = form.get("name") ?? "";
      const pendingId = Number.parseInt(form.get("id") ?? "", 10);
      if (pathname === "/settings/tags/add") {
        catalog().addUsageTag(name, form.get("note") ?? "");
      } else if (pathname === "/settings/tags/rename") {
        catalog().renameUsageTag(name, form.get("newName") ?? "");
      } else if (pathname === "/settings/tags/note") {
        catalog().setUsageTagNote(name, form.get("note") ?? "");
      } else if (pathname === "/settings/tags/merge") {
        // 几个并成一个：先并进留下的那个，要起新名字的再给它改名
        const into = form.get("into") ?? "";
        catalog().mergeUsageTags(form.getAll("name"), into);
        const newName = form.get("newName")?.trim();
        if (newName && newName !== into) {
          catalog().renameUsageTag(into, newName);
        }
      } else if (pathname === "/settings/tags/delete") {
        catalog().deleteUsageTag(name);
      } else if (pathname === "/settings/tags/pending/adopt") {
        extra.result = catalog().adoptPendingTag(pendingId);
      } else if (pathname === "/settings/tags/pending/merge") {
        extra.result = catalog().mergePendingTag(
          pendingId,
          form.get("into") ?? ""
        );
      } else if (pathname === "/settings/tags/pending/discard") {
        catalog().discardPendingTag(pendingId);
      } else {
        throw new Error("标签操作不存在");
      }
    } catch (error) {
      settingsRefused(
        400,
        error instanceof Error ? error.message : "标签操作失败"
      );
      return true;
    }
    settingsChanged("tags", extra);
    return true;
  }

  return false;
}
