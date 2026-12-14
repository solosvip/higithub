// 草稿的两张页面：仓库事实预览、AI 整理预览
import type { AuthenticatedUser } from "../../auth/index.ts";
import type { CollectionDraft } from "../../catalog/index.ts";
import type { RepositorySnapshot } from "../../github/index.ts";
import type { Usage } from "../../organizer/index.ts";
import type { NavData } from "./category-tree.ts";
import { escapeHtml } from "./html.ts";
import type { TagKind } from "./library-search.ts";
import { categoryPath } from "./organize.ts";
import { renderPageHeader, renderShell } from "./page-shell.ts";

export function renderRepositoryPreview(
  user: AuthenticatedUser,
  nav: NavData,
  repository: RepositorySnapshot,
  state: { draftId?: string; errorMessage?: string; pending?: boolean } = {}
): string {
  const topics = repository.topics.length
    ? repository.topics
        .map((topic) => `<li class="tag">${escapeHtml(topic)}</li>`)
        .join("")
    : '<li class="muted-value">暂无 Topics</li>';
  return renderShell({
    user,
    nav,
    refreshSeconds: state.pending ? 3 : undefined,
    header: renderPageHeader(repository.fullName, {
      backHref: "/",
      backLabel: "收藏库",
    }),
    content: `
        <article class="preview-card" aria-labelledby="preview-title">
          <h2 id="preview-title" class="preview-title">仓库事实预览</h2>
          <p class="empty-description">${escapeHtml(repository.description ?? "GitHub 没有提供项目描述")}</p>
          ${state.pending ? '<p class="pending-status" role="status">AI 正在整理这个仓库，整理完成后本页会自动显示结果…</p>' : ""}
          <dl class="metadata-grid">
            <div><dt>主要语言</dt><dd>${escapeHtml(repository.primaryLanguage ?? "未标注")}</dd></div>
            <div><dt>许可证</dt><dd>${escapeHtml(repository.license?.spdxId ?? "未标注")}</dd></div>
            <div><dt>Stars</dt><dd>${repository.stars.toLocaleString("zh-CN")}</dd></div>
            <div><dt>状态</dt><dd>${repository.archived ? "已归档" : "活跃"}</dd></div>
            <div><dt>更新时间</dt><dd><time datetime="${escapeHtml(repository.updatedAt)}">${escapeHtml(repository.updatedAt.slice(0, 10))}</time></dd></div>
          </dl>
          <h3 class="section-title">Topics</h3>
          <ul class="tag-list">${topics}</ul>
          ${state.errorMessage ? `<p class="form-error" role="alert">${escapeHtml(state.errorMessage)}</p>` : ""}
          <div class="preview-actions">
            ${
              state.draftId && !state.pending
                ? `<form action="/drafts/${encodeURIComponent(state.draftId)}/regenerate" method="post">\
<button class="button button-primary" type="submit">让 AI 重新整理</button></form>`
                : ""
            }
            <a class="button button-secondary" href="${escapeHtml(repository.canonicalUrl)}" target="_blank" rel="noreferrer">打开 GitHub</a>
          </div>
        </article>`,
  });
}

export function renderOrganizationPreview(
  user: AuthenticatedUser,
  nav: NavData,
  draft: CollectionDraft,
  errorMessage?: string,
  form?: URLSearchParams
): string {
  const categories = nav.categories;
  if (!draft.organization) {
    return renderRepositoryPreview(user, nav, draft.repository, {
      draftId: draft.id,
      errorMessage: errorMessage ?? "AI 整理结果尚未生成",
    });
  }
  const organization = draft.organization;
  const selectedCategoryId = form?.get("categoryId") ?? organization.categoryId;
  const categoryOptions = categories
    .filter((category) => category.enabled)
    .map(
      (category) =>
        `<option value="${escapeHtml(category.id)}"${category.id === selectedCategoryId ? " selected" : ""}>\
${escapeHtml(categoryPath(category, categories))}</option>`
    )
    .join("");
  return renderShell({
    user,
    nav,
    header: renderPageHeader(draft.repository.fullName, {
      backHref: "/",
      backLabel: "收藏库",
    }),
    content: `
        <article class="preview-card" aria-labelledby="organization-title">
          <h2 id="organization-title" class="preview-title">AI 整理预览</h2>
          <p class="one-line">${escapeHtml(organization.oneLine)}</p>
          <p class="empty-description">${escapeHtml(organization.detailedSummary)}</p>
          <dl class="metadata-grid">
            <div><dt>主要语言</dt><dd>${escapeHtml(draft.repository.primaryLanguage ?? "未标注")}</dd></div>
            <div><dt>许可证</dt><dd>${escapeHtml(draft.repository.license?.spdxId ?? "未标注")}</dd></div>
            <div><dt>Stars</dt><dd>${draft.repository.stars.toLocaleString("zh-CN")}</dd></div>
            <div><dt>仓库状态</dt><dd>${draft.repository.archived ? "已归档" : "活跃"}</dd></div>
          </dl>
          <section class="detail-section"><h2>核心能力</h2>${renderTextList(organization.capabilities)}</section>
          <section class="detail-section"><h2>适用场景</h2>${renderTextList(organization.scenarios)}</section>
          ${organization.usage ? `<section class="detail-section"><h2>怎么用上</h2>${renderTextList(usageLines(organization.usage))}</section>` : ""}
          ${
            organization.aliases?.length
              ? `<section class="detail-section"><h2>别人会怎么叫它</h2><p>${escapeHtml(organization.aliases.join("、"))}</p></section>`
              : ""
          }
          ${organization.newCategorySuggestion ? `<p class="suggestion">分类建议：${escapeHtml(organization.newCategorySuggestion)}</p>` : ""}
          ${
            organization.suggestedTags?.length
              ? `<p class="suggestion">标签建议：${escapeHtml(organization.suggestedTags.join("、"))}\
（你的标签表里没有，确认收藏后放进设置的「待收标签」）</p>`
              : ""
          }
          ${errorMessage ? `<p class="form-error" role="alert">${escapeHtml(errorMessage)}</p>` : ""}
          <form action="/drafts/${encodeURIComponent(draft.id)}/save" method="post">
            <label class="field-label" for="category">分类</label>
            <select id="category" name="categoryId">${categoryOptions}</select>
            ${renderTagFields("usageTag", "用途标签", organization.usageTags, form)}
            ${renderTagFields("techTag", "技术标签", organization.techTags, form)}
            <div class="preview-actions"><button class="button button-primary" type="submit">确认收藏</button></div>
          </form>
          <div class="secondary-actions">
            <form action="/drafts/${encodeURIComponent(draft.id)}/regenerate" method="post">\
<button class="button button-secondary" type="submit">重新生成</button></form>
            <form action="/drafts/${encodeURIComponent(draft.id)}/cancel" method="post"><button class="button button-secondary" type="submit">取消</button></form>
          </div>
        </article>`,
  });
}

const usageLines = ({ forms, selfHost, needsKey }: Usage): string[] => [
  forms.join("、"),
  selfHost ? "要自己部署" : "不用自己部署",
  needsKey ? "要填密钥" : "不用填密钥",
];

function renderTextList(items: string[]): string {
  return `<ul class="text-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function renderTagFields(
  name: TagKind,
  label: string,
  tags: string[],
  form?: URLSearchParams
): string {
  const checked = form?.getAll(name) ?? tags;
  const additions = `${name}Added`;
  const choices = tags
    .map(
      (tag) =>
        `<label><input type="checkbox" name="${name}" value="${escapeHtml(tag)}"${checked.includes(tag) ? " checked" : ""}> ${escapeHtml(tag)}</label>`
    )
    .join("");
  return `<fieldset>
    <legend>${label}${tags.length ? "（取消勾选即可删除）" : ""}</legend>
    ${choices ? `<div class="tag-choices">${choices}</div>` : ""}
    <div class="tag-add">
      <label class="field-label" for="${additions}">新增${label}（每行一个）</label>
      <textarea class="collection-edit-input" id="${additions}" name="${additions}" rows="2">
${escapeHtml(form?.get(additions) ?? "")}</textarea>
    </div>
  </fieldset>`;
}
