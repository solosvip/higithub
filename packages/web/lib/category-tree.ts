// 侧栏里的分类树，和每个分类行上的操作菜单
import type { Category, Collection } from "../../catalog/index.ts";
import {
  renderAllCollectionsIcon,
  renderAppearancePicker,
  renderCategoryIcon,
  toneClass,
} from "./category-appearance.ts";
import { escapeHtml } from "./html.ts";
import { chevronIcon, icon } from "./icons.ts";

export interface NavData {
  categories: Category[];
  collections: Collection[];
  /** 当前页面的查询串，操作完原样带回来，人不会被弹回全部收藏 */
  returnQuery?: string | undefined;
  activeCategoryId?: string | undefined;
  active?:
    "library" | "friends" | "imports" | "archive" | "settings" | undefined;
}

export function renderCategoryTree(nav: NavData): string {
  const { categories, collections, activeCategoryId } = nav;
  const enabled = categories.filter((category) => category.enabled);
  const roots = enabled.filter((category) => !category.parentId);
  const collectionCount = (category: Category): number => {
    const categoryIds = new Set([
      category.id,
      ...enabled
        .filter((candidate) => candidate.parentId === category.id)
        .map((candidate) => candidate.id),
    ]);
    return collections.filter((collection) =>
      categoryIds.has(collection.category.id)
    ).length;
  };
  const link = (category: Category, href: string, label: string): string =>
    `<a class="category-link ${toneClass(category.color)}${activeCategoryId === category.id ? " is-active" : ""}" \
href="${href}" data-category-id="${escapeHtml(category.id)}">${renderCategoryIcon(category)}<span class="sidebar-label">\
${escapeHtml(label)}</span><span class="tree-count">${collectionCount(category)}</span></a>`;
  // 有子分类的挂折叠开关，没有的用等宽占位保持文字对齐
  const node = (category: Category, children: Category[]): string => {
    const href = `/?categoryId=${encodeURIComponent(category.id)}`;
    const isRoot = !category.parentId;
    const menu = renderRowMenu(category, isRoot, nav.returnQuery ?? "");
    if (!children.length) {
      return `<li class="tree-node">
        <div class="tree-row"><span class="tree-toggle is-empty" aria-hidden="true"></span>${link(category, href, category.name)}${menu}</div>
      </li>`;
    }
    const toggleId = `tree-${category.id}`;
    // 默认展开：无 JS 时折叠状态存不住，页面一跳转就会重置，
    // 所以以「全部可见」为默认，折叠只作为当次浏览的临时收起
    return `<li class="tree-node">
      <input class="tree-toggle-input" type="checkbox" id="${escapeHtml(toggleId)}" checked>
      <div class="tree-row">
        <label class="tree-toggle" for="${escapeHtml(toggleId)}" aria-label="展开或折叠「${escapeHtml(category.name)}」">${chevronIcon}</label>
        ${link(category, href, category.name)}
        ${menu}
      </div>
      <ul class="subcategory-list">${children.map((child) => node(child, [])).join("")}</ul>
    </li>`;
  };
  const items = roots
    .map((root) =>
      node(
        root,
        enabled.filter((category) => category.parentId === root.id)
      )
    )
    .join("");
  return `<nav class="sidebar-tree" aria-label="收藏分类">
    <div class="sidebar-heading">
      <span class="sidebar-heading-label">分类</span>
      <span class="sidebar-heading-actions">
        <a class="icon-button" href="/settings#/categories" title="管理分类：重命名、排序、停用与启用" aria-label="管理分类：重命名、排序、停用与启用">${icon("settings")}</a>
        ${renderAddCategoryForm("新增一级分类", undefined, nav.returnQuery ?? "")}
      </span>
    </div>
    <ul class="category-tree">
      <li class="tree-node">
        <div class="tree-row"><span class="tree-toggle is-empty" aria-hidden="true"></span>\
<a class="category-link${nav.active === "library" && !activeCategoryId ? " is-active" : ""}" href="/">${renderAllCollectionsIcon()}\
<span class="sidebar-label">全部收藏</span><span class="tree-count">${collections.length}</span></a></div>
      </li>
      ${items}
    </ul>
  </nav>`;
}

// 行内新增分类：原生 details 弹层，无需跳转管理页
const libraryQueryKeys = [
  "q",
  "categoryId",
  "language",
  "sort",
  "usageTag",
  "techTag",
];

/** 把回传的查询串按白名单重建成收藏库地址；removedCategoryId 用于删掉刚被删的筛选条件 */
export function libraryLocation(
  returnQuery: string,
  removedCategoryId = ""
): string {
  const incoming = new URLSearchParams(returnQuery);
  const kept = new URLSearchParams();
  for (const key of libraryQueryKeys) {
    for (const value of incoming.getAll(key)) {
      if (key === "categoryId" && value === removedCategoryId) continue;
      if (value) kept.append(key, value);
    }
  }
  const query = kept.toString();
  return query ? `/?${query}` : "/";
}

function renderRowMenu(
  category: Category,
  isRoot: boolean,
  returnQuery: string
): string {
  const name = escapeHtml(category.name);
  const id = escapeHtml(category.id);
  // 总是带上，即使现在没有条件：首页脚本换过条件后会改它，操作完回到当时那一屏
  const returnField = `<input type="hidden" name="returnQuery" value="${escapeHtml(returnQuery)}">`;
  const hidden = `<input type="hidden" name="categoryId" value="${id}"><input type="hidden" name="returnTo" value="/">${returnField}`;
  const action = (
    href: string,
    extraFields: string,
    iconName: Parameters<typeof icon>[0],
    label: string,
    danger = false
  ): string =>
    `<li><form action="${href}" method="post">${hidden}${extraFields}<button class="row-menu-item${danger ? " row-menu-danger" : ""}" type="submit">\
${icon(iconName)}<span>${label}</span></button></form></li>`;
  // 需要输入的两项做成二级折叠：菜单默认只有一竖排动作，点了才出输入框
  const withInput = (
    href: string,
    extraFields: string,
    iconName: Parameters<typeof icon>[0],
    label: string,
    fieldId: string,
    value: string,
    placeholder: string
  ): string =>
    `<li><details class="row-menu-sub">
      <summary class="row-menu-item">${icon(iconName)}<span>${label}</span></summary>
      <form class="row-menu-form" action="${href}" method="post">
        ${hidden}${extraFields}
        <label class="visually-hidden" for="${fieldId}">${label}「${name}」</label>
        <input id="${fieldId}" name="name" value="${value}" required maxlength="30" placeholder="${placeholder}">
        <button class="button button-quiet" type="submit">确定</button>
      </form>
    </details></li>`;
  return `<details class="row-menu" data-category-id="${id}">
    <summary class="icon-button row-menu-trigger" title="「${name}」的操作" aria-label="「${name}」的操作">${icon("more")}</summary>
    <div class="row-menu-body">
      <ul class="row-menu-list">
        ${withInput("/settings/categories/rename", "", "edit", "改名", `rename-row-${id}`, name, "分类名称")}
        ${
          isRoot
            ? withInput(
                "/settings/categories/add",
                `<input type="hidden" name="parentId" \
value="${id}">`,
                "plus",
                "新建子分类",
                `add-row-${id}`,
                "",
                "子分类名称"
              )
            : ""
        }
        <li><details class="row-menu-sub">
          <summary class="row-menu-item">${icon("swatch")}<span>颜色和图标</span></summary>
          <form class="row-menu-form row-menu-appearance" action="/settings/categories/appearance" method="post">
            ${hidden}${renderAppearancePicker(category)}
            <button class="button button-quiet" type="submit">确定</button>
          </form>
        </details></li>
        ${action("/settings/categories/move", '<input type="hidden" name="direction" value="up">', "arrow-up", "上移")}
        ${action("/settings/categories/move", '<input type="hidden" name="direction" value="down">', "arrow-down", "下移")}
        <li><details class="row-menu-sub">
          <summary class="row-menu-item row-menu-danger">${icon("trash")}<span>删除</span></summary>
          <div class="row-menu-confirm">
            <p>删除本分类，该分类下所有的项目会移动到「其他」分类，收藏不会丢。</p>
            <form action="/settings/categories/delete" method="post">${hidden}<button class="button button-secondary \
row-menu-danger" type="submit">确认删除</button></form>
          </div>
        </details></li>
      </ul>
    </div>
  </details>`;
}

function renderAddCategoryForm(
  label: string,
  parentId?: string,
  returnQuery = ""
): string {
  return `<details class="add-category">
    <summary class="icon-button" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">+</summary>
    <form class="add-category-form" action="/settings/categories/add" method="post">
      <input type="hidden" name="returnTo" value="/">
      <input type="hidden" name="returnQuery" value="${escapeHtml(returnQuery)}">
      ${parentId ? `<input type="hidden" name="parentId" value="${escapeHtml(parentId)}">` : ""}
      <input name="name" required maxlength="30" aria-label="${escapeHtml(label)}" placeholder="${parentId ? "子分类名称" : "分类名称"}">
      <button class="button button-quiet" type="submit">添加</button>
    </form>
  </details>`;
}
