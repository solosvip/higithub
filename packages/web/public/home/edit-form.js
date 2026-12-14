// 预览栏里「改简介和标签」的那张表单：长什么样、怎么加标签。保存在 inspector.js。

import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";

// 改简介和标签：就在预览栏里改，保存后墙和搜索马上用新的
function tagEditor(db, kind, label, tags, limit) {
  const fromTable = kind === "utags";
  const hint = fromTable
    ? "从标签表里挑，最多 4 个；表里没有的会收进表"
    : `最多 4 个，每个不超过 ${limit} 个字`;
  const placeholder = fromTable
    ? "从标签表里挑一个，回车确定"
    : "加一个标签，回车确定";
  return `<fieldset class="edit-tags" data-kind="${kind}"><legend>${label}<small>${hint}</small></legend><div class="edit-chips">${tags
    .map(
      (tag) =>
        `<span class="edit-chip"><span>${escapeHtml(tag)}</span><button type="button" data-remove-tag aria-label="去掉「${escapeHtml(tag)}」">\
${icon("close")}</button></span>`
    )
    .join(
      ""
    )}</div><div class="edit-add"><input type="text" maxlength="${limit}" list="${kind}-suggestions" placeholder="${placeholder}" aria-label="加一个${label}">\
<button class="btn" type="button" data-add-tag>加上</button></div><datalist id="${kind}-suggestions">${db.tagSuggestions[
    kind
  ]
    .map((tag) => `<option value="${escapeHtml(tag)}"></option>`)
    .join(
      ""
    )}</datalist><p class="edit-error" data-tag-error role="alert" hidden></p></fieldset>`;
}

export function editHtml(item, db) {
  return `<form class="insp-edit" data-edit-form><h2 class="insp-edit-title">改简介和标签</h2><label class="edit-label" for="edit-one">一句话简介</label>\
<input class="edit-input" id="edit-one" name="one" type="text" required maxlength="${Math.max(db.limits.oneLine, (item.one ?? "").length)}" \
value="${escapeHtml(item.one ?? "")}">\
${tagEditor(db, "utags", "用途标签", item.utags ?? [], db.limits.usageTag)}${tagEditor(db, "ttags", "技术标签", item.ttags ?? [], db.limits.techTag)}\
<p class="edit-error" data-save-error role="alert" hidden></p><div class="edit-actions"><button class="btn btn--primary" type="submit">保存</button>\
<button class="btn btn--ghost" type="button" data-act="cancel-edit">取消</button></div></form>`;
}

// 同一个标签：不分大小写、全半角，不管空格
export const tagKey = (tag) =>
  tag.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");

/** 把输入框里的字加成一个标签 */
export function addTag(fieldset, db) {
  const input = fieldset.querySelector("input");
  let value = input.value.trim();
  if (!value) return;
  const chips = fieldset.querySelector(".edit-chips");
  const existing = [...chips.querySelectorAll(".edit-chip > span")].map(
    (node) => node.textContent
  );
  // 提示写在这一组标签自己下面
  const error = fieldset.querySelector("[data-tag-error]");
  error.hidden = true;
  if (fieldset.dataset.kind === "utags") {
    // 表里有同一个就用表里的写法
    value = db.usageTags.find((tag) => tagKey(tag) === tagKey(value)) ?? value;
  }
  const already = existing.some((tag) => tagKey(tag) === tagKey(value));
  if (!already && existing.length >= 4) {
    error.textContent = "最多 4 个，先去掉一个再加";
    error.hidden = false;
    return;
  }
  if (!already) {
    const chip = document.createElement("span");
    chip.className = "edit-chip";
    chip.innerHTML = `<span>${escapeHtml(value)}</span><button type="button" data-remove-tag aria-label="去掉「${escapeHtml(value)}」">${icon("close")}</button>`;
    chips.append(chip);
  }
  input.value = "";
  input.focus();
}

/** 表单里现在留着哪几个标签 */
export const tagsOf = (form, kind) =>
  [...form.querySelectorAll(`[data-kind="${kind}"] .edit-chip > span`)].map(
    (node) => node.textContent
  );

/** 表单里有没有改了还没保存的；打了一半、还没加上的标签也算 */
export const isDirty = (form, item) =>
  form.elements.one.value.trim() !== (item.one ?? "").trim() ||
  ["utags", "ttags"].some(
    (kind) =>
      JSON.stringify(tagsOf(form, kind)) !== JSON.stringify(item[kind] ?? [])
  ) ||
  [...form.querySelectorAll(".edit-add input")].some((input) =>
    input.value.trim()
  );
