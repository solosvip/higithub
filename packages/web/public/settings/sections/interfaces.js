// 接口：三组，各管一件事。填好的收成一行，要改才展开。
//   基础分析  整理收藏（地址、模型、密钥、测试）
//   生图      重新生成封面（地址、模型、密钥、同时生成的数量、额外参数、封面提示词、测试生成）
//   向量      语义搜索，选填（地址、模型、密钥、测试；老收藏补算在 interface-vector.js）

import { icon } from "../icons.js";
import { escapeHtml, paintBars, toast } from "../kit.js";
import { state, store, send } from "../store.js";
import { advance, vectorPanel, vectorState } from "./interface-vector.js";

const kinds = [
  {
    id: "chat",
    unfilled: "没填",
    name: "基础分析",
    purpose: "整理收藏时用：读 README，写中文简介，挑分类和标签",
    modelHint: "填服务商支持的对话模型",
    idle: "还没填。收藏和同步都要靠它整理，没填就收不进来。",
    path: "/settings/data/ai",
    testing: "会真的用一个示例项目整理一次，一般十几秒。",
    untested: "会真的用一个示例项目整理一次。",
    saved: "基础分析接口保存了。点「测试」看看通不通。",
  },
  {
    id: "image",
    unfilled: "没填",
    name: "生图",
    purpose: "点「重新生成封面」时用：让 AI 画一张 2:1 的封面",
    modelHint: "填服务商支持 2:1 的生图模型",
    idle: "还没填。不填也能用：封面取项目自带的图、README 或仓库里的图，都没有就画一张星图。",
    path: "/settings/data/cover",
    saved: "生图接口保存了。用「测试生成一张」看看效果。",
  },
  {
    id: "vector",
    unfilled: "没填（选填）",
    name: "向量",
    optional: true,
    purpose: "搜索时用：在拆词对上的结果后面，补上意思相近的",
    addressHelp:
      "写到 /v1 为止。Gemini 填 https://generativelanguage.googleapis.com/v1beta",
    modelHint: "比如 text-embedding-3-small",
    modelHelp: "Gemini 填 gemini-embedding-2",
    idle: "不填一切照常，搜索只按拆开的词去对；填了以后，「做幻灯片的」也能找到写着「PPT」的项目。",
    path: "/settings/data/vector",
    testing: "会真的把一句话算成向量，一般一两秒。",
    untested: "会真的把一句话算成向量。",
    saved: "向量接口保存了。点「测试」看看通不通。",
  },
];

// 这一页里测过的结果（不存到服务器，刷新就没了）
const tests = { chat: null, vector: null };
const hostOf = (url) => url.replace(/^https?:\/\//, "");
const data = (kind) => state.interfaces[kind.id] ?? { filled: false };

export default {
  id: "interfaces",
  label: "接口",
  icon: "plug",
  lead: "三组接口各管一件事，各填各的、各用各的额度。每人一份。密钥加密保存，存了以后页面不再显示，也不进导出。",
  count(s) {
    return `${kinds.filter(({ id }) => s.interfaces[id].filled).length}/${kinds.length}`;
  },
  flag: (s) =>
    s.interfaces.chat.filled || s.interfaces.chat.fromServer ? 0 : 1,
  status: (s) =>
    kinds
      .map(({ id, name, unfilled }) => {
        const { filled, fromServer } = s.interfaces[id];
        return `${name}${filled ? "已填" : fromServer ? "用部署时配的" : unfilled}`;
      })
      .join(" · "),

  mount(host) {
    let openId =
      new URLSearchParams(window.location.search)
        .get("open")
        ?.replace(/^if:/, "") ?? null;
    if (!kinds.some((kind) => kind.id === openId)) openId = null;
    const testing = new Set();
    let backfillLater = false;

    const stateText = (kind, item) => {
      if (!item.filled) {
        if (kind.optional) return "没填，不影响使用";
        return kind.id === "chat" && item.fromServer
          ? "没填，用部署时配的那一套"
          : "还没填";
      }
      if (kind.id in tests) {
        const test = tests[kind.id];
        if (test) return `已填，刚测过，${test.ok ? "通了" : "没通"}`;
        return vectorState(item) || "已填";
      }
      const cover = item.cover;
      if (cover?.phase === "ok") return "已填，测试生成成功";
      if (cover?.phase === "fail") return "已填，测试生成没成";
      return "已填";
    };
    const dotClass = (kind, item) => {
      if (!item.filled)
        return kind.id === "chat" && item.fromServer ? "dot--ok" : "dot--none";
      const failed =
        (tests[kind.id] && !tests[kind.id].ok) ||
        item.progress?.phase === "stopped" ||
        item.cover?.phase === "fail";
      return failed ? "dot--fail" : "dot--ok";
    };

    function testPanel(kind) {
      if (testing.has(kind.id))
        return `<div class="callout"><p class="callout-title"><span class="spinner"></span>正在测试…</p><p>${kind.testing}</p></div>`;
      const test = tests[kind.id];
      if (!test) {
        return `<div class="callout callout--idle"><p class="callout-title">还没测过</p>\
<p>保存以后点「测试」，${kind.untested}失败的话，这里原样显示服务商回的话。</p></div>`;
      }
      return `<div class="callout${test.ok ? " callout--ok" : " callout--failed"}"><p class="callout-title">${icon(test.ok ? "check" : "warning")}${test.ok ? "通了" : "没通"}</p><p${test.ok ? "" : ' class="callout-raw"'}>${escapeHtml(test.message)}</p></div>`;
    }

    function coverPanel(item) {
      const cover = item.cover;
      if (!cover) {
        return `<div class="callout callout--idle"><p class="callout-title">还没测过</p><p>${item.filled ? "用下面的「测试生成一张」画一张看看，会真的调用一次生图接口。" : "保存以后，可以用一个示例项目画一张看看。"}失败的话，这里原样显示服务商回的话。</p></div>`;
      }
      if (cover.phase === "running")
        return `<div class="callout"><p class="callout-title"><span class="spinner"></span>正在生成测试封面</p><p>示例项目 ExampleTool，已等 ${cover.waited} 秒；一张大约要半分钟，好了这里会自己显示。</p></div>`;
      if (cover.phase === "fail")
        return `<div class="callout callout--failed"><p class="callout-title">${icon("warning")}测试生成失败（用了 ${cover.seconds} 秒）</p><p class="callout-raw">${escapeHtml(cover.message)}</p></div>`;
      return `<figure class="testcover"><span class="testcover-img"><img src="${cover.image}" alt="测试生成的封面：示例项目 ExampleTool"></span><figcaption>${icon("check")}可以用：这张用了 ${cover.seconds} 秒，压成封面规格后 ${cover.kilobytes}KB。</figcaption></figure>`;
    }

    function formHtml(kind, item) {
      const keyHint = item.filled
        ? "已经存了一把，留空就不换"
        : "粘贴 API 密钥";
      const help = (words) =>
        words ? `<span class="field-help">${words}</span>` : "";
      const common = `<label class="field"><span class="field-label">接口地址</span>
<input class="input input--mono" type="url" name="baseUrl" value="${escapeHtml(item.baseUrl)}"
placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false">
${help(kind.addressHelp ?? "写到 /v1 为止。")}<span class="field-err" data-err="baseUrl"></span></label>
<label class="field"><span class="field-label">模型</span>
<input class="input input--mono" type="text" name="model" value="${escapeHtml(item.model)}"
placeholder="${escapeHtml(kind.modelHint)}" autocomplete="off" spellcheck="false">
${help(kind.modelHelp)}<span class="field-err" data-err="model"></span></label>
<label class="field"><span class="field-label">API 密钥</span>
<input class="input input--mono" type="password" name="apiKey" value=""
placeholder="${keyHint}" autocomplete="new-password">
${help(item.filled ? "出于安全，存过的密钥不会再显示出来。" : "加密保存；存了以后这里不再显示，也不进导出。")}\
<span class="field-err" data-err="apiKey"></span></label>`;
      const imageExtra =
        kind.id === "image"
          ? `<div class="field"><span class="field-label" id="conc-label">同时生成的数量</span><div class="stepper" role="group" aria-labelledby="conc-label"><button class="btn btn--icon" type="button" data-act="conc-down" aria-label="少一张"${item.concurrency <= 1 ? " disabled" : ""}>−</button><output data-conc>${item.concurrency}</output><button class="btn btn--icon" type="button" data-act="conc-up" aria-label="多一张"${item.concurrency >= 8 ? " disabled" : ""}>+</button></div><span class="field-help">1 到 8。一次点了好几个「重新生成」时，最多同时画几张；太多服务商可能限流。</span></div>
<label class="field"><span class="field-label">额外参数<small>选填</small></span><textarea class="textarea textarea--mono" name="extra" rows="3" maxlength="2000" spellcheck="false" placeholder='不需要就留空。例：{"quality":"high"}'>${escapeHtml(item.extra)}</textarea><span class="field-help">写成 JSON，会一起发给生图接口。封面固定要 2:1；服务商只认像素写法时，可以写 {"size":"2048x1024"}。不能改模型、提示词和张数，也不要把密钥写在这里。</span><span class="field-err" data-err="extra"></span></label>`
          : "";
      const acts = `<div class="form-acts"><button class="btn btn--primary" type="submit">保存</button>${
        kind.id in tests
          ? `<button class="btn" type="button" data-act="test"${item.filled && !testing.has(kind.id) ? "" : " disabled"}>测试</button>${
              item.filled
                ? ""
                : '<span class="form-note">先保存，才能测试。</span>'
            }`
          : ""
      }</div>`;
      const side = `<div class="if-side"><h4 class="if-h">测试结果</h4><div data-test>${kind.id in tests ? testPanel(kind) : coverPanel(item)}</div>${
        kind.id === "vector"
          ? `<h4 class="if-h if-h--gap">老收藏的向量</h4><div data-vector>${vectorPanel(item, backfillLater)}</div>`
          : ""
      }</div>`;
      const max = state.limits.coverPrompt;
      const prompt =
        kind.id === "image"
          ? `<div class="if-prompt"><div class="if-prompt-main"><h4 class="if-h">封面提示词<span class="pill">${item.promptCustom ? "自己改过的" : "默认版"}</span></h4>
<p class="field-help">重新生成封面和测试生成都按这份画。<code>{项目名}</code>、<code>{项目介绍}</code> 画图时会换成每个项目的名字和介绍，这两个都要留着。</p>
<textarea class="textarea" name="prompt" rows="13" maxlength="${max}" spellcheck="false" aria-label="封面提示词">${escapeHtml(item.prompt)}</textarea>
<p class="field-foot"><span class="field-err" data-err="prompt"></span><span class="counter" data-prompt-count>${item.prompt.length} / ${max}</span></p>
<div class="form-acts"><button class="btn" type="button" data-act="save-prompt" disabled>保存提示词</button><button class="btn btn--ghost" type="button" data-act="reset-prompt"${item.promptCustom ? "" : " hidden"}>恢复默认</button></div></div>
<div class="if-prompt-side"><h4 class="if-h">测试生成</h4><p class="field-help">用一个固定的示例项目画一张，看看效果和用时。会真的调用一次生图接口，按上面这份提示词画。画好的图只给你看，不会变成哪个收藏的封面。</p><div class="form-acts"><button class="btn" type="button" data-act="test-cover"${item.filled && item.cover?.phase !== "running" ? "" : " disabled"}>测试生成一张</button></div>${item.filled ? "" : '<p class="form-note">先保存接口，才能测试生成。</p>'}</div></div>`
          : "";
      return `<div class="if-body"><form class="if-form" data-form="${kind.id}" novalidate>${common}${imageExtra}${acts}</form>${side}${prompt}</div>`;
    }

    function blockHtml(kind) {
      const item = data(kind);
      const open = openId === kind.id;
      const sum = item.filled
        ? `<span class="if-sum"><code>${escapeHtml(hostOf(item.baseUrl))}</code><code>${escapeHtml(item.model)}</code></span>`
        : `<span class="if-sum if-sum--idle">${escapeHtml(kind.id === "chat" && item.fromServer ? "没自己填，整理时用部署时配的那一套。想用自己的额度，在这里填。" : kind.idle)}</span>`;
      const edit = `${open ? "收起" : item.filled ? "改" : "现在填"}${icon(open ? "chevronDown" : "chevronRight")}`;
      return `<article class="if${open ? " is-open" : ""}" data-if="${kind.id}">
  <button class="if-head" type="button" aria-expanded="${open}" data-toggle="${kind.id}">
    <span class="dot ${dotClass(kind, item)}"></span>
    <span class="if-name">${kind.name}${kind.optional ? "<small>选填</small>" : ""}</span>
    <span class="if-for">${escapeHtml(kind.purpose)}</span>
    ${sum}
    <span class="if-state">${stateText(kind, item)}</span>
    <span class="if-edit">${edit}</span>
  </button>
  ${open ? formHtml(kind, item) : ""}
</article>`;
    }

    function render() {
      host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(lead)}</p></div>
<div class="if-list">${kinds.map(blockHtml).join("")}</div>`;
      paintBars(host);
    }
    const lead = this.lead;

    /** 只换测试那一格和头上那一行，正在填的表单不动 */
    function paintTest(kind) {
      const block = host.querySelector(`[data-if="${kind.id}"]`);
      if (!block) return;
      const item = data(kind);
      const panel = block.querySelector("[data-test]");
      if (panel)
        panel.innerHTML = kind.id in tests ? testPanel(kind) : coverPanel(item);
      const head = block.querySelector(".if-head");
      head.querySelector(".dot").className = `dot ${dotClass(kind, item)}`;
      head.querySelector(".if-state").textContent = stateText(kind, item);
      const testButton = block.querySelector(
        kind.id in tests ? '[data-act="test"]' : '[data-act="test-cover"]'
      );
      if (testButton)
        testButton.disabled =
          !item.filled ||
          testing.has(kind.id) ||
          item.cover?.phase === "running";
    }

    /** 补算到哪了：只换这一格和头上那一行，正在填的表单不动 */
    function paintVector() {
      const kind = kinds.find(({ id }) => id === "vector");
      const item = data(kind);
      const panel = host.querySelector("[data-vector]");
      const html = vectorPanel(item, backfillLater);
      if (panel && !advance(panel, item) && panel.dataset.html !== html) {
        panel.dataset.html = html;
        panel.innerHTML = html;
      }
      paintBars(host);
      paintTest(kind);
    }

    async function runTest(kind) {
      testing.add(kind.id);
      paintTest(kind);
      try {
        tests[kind.id] = (await send(`${kind.path}/test`)).test;
      } catch (error) {
        tests[kind.id] = { ok: false, message: error.message };
      }
      testing.delete(kind.id);
      if (kind.id === "vector") paintVector();
      else paintTest(kind);
      store.emit("interfaces-test");
    }

    host.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target.closest("[data-form]");
      const kind = kinds.find((item) => item.id === form.dataset.form);
      const item = data(kind);
      const value = (name) => form.elements[name]?.value.trim() ?? "";
      const errors = {};
      const url = value("baseUrl");
      if (!/^https?:\/\/[^\s/]+/i.test(url))
        errors.baseUrl = "接口地址要是 http 或 https 开头的完整地址。";
      if (!value("model")) errors.model = "模型要填。";
      if (!item.filled && !value("apiKey"))
        errors.apiKey = "第一次填，密钥要填。";
      if (kind.id === "image" && value("extra")) {
        // 和服务器同一套说法；浏览器自带的解析报错是英文，不给人看
        try {
          const parsed = JSON.parse(value("extra"));
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            errors.extra = "额外参数必须是一个 JSON 对象（用大括号括起来）";
        } catch {
          errors.extra =
            '额外参数要写成 JSON，例如 {"resolution":"1k","quality":"high"}';
        }
      }
      form.querySelectorAll("[data-err]").forEach((el) => {
        const message = errors[el.dataset.err] ?? "";
        el.textContent = message;
        el.closest(".field").classList.toggle("is-bad", Boolean(message));
      });
      if (Object.keys(errors).length)
        return form.querySelector(".is-bad input, .is-bad textarea")?.focus();
      const fields = [
        ["baseUrl", url],
        ["model", value("model")],
        ["apiKey", form.elements.apiKey.value],
      ];
      if (kind.id === "image") {
        fields.push(
          ["concurrency", form.querySelector("[data-conc]").textContent],
          ["extraParameters", value("extra")]
        );
      }
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await send(kind.path, { fields });
      } catch (error) {
        submit.disabled = false;
        return toast(error.message);
      }
      if (kind.id in tests) tests[kind.id] = null;
      if (kind.id === "vector") backfillLater = false;
      store.emit("interfaces");
      render();
      toast(kind.saved);
    });

    host.addEventListener("input", (event) => {
      if (event.target.name !== "prompt") return;
      const text = event.target.value;
      host.querySelector("[data-prompt-count]").textContent =
        `${text.length} / ${state.limits.coverPrompt}`;
      host.querySelector('[data-act="save-prompt"]').disabled =
        text === state.interfaces.image.prompt;
    });

    async function savePrompt(text, done) {
      try {
        await send("/settings/data/cover/prompt", {
          fields: [["prompt", text]],
        });
      } catch (error) {
        const err = host.querySelector('[data-err="prompt"]');
        if (err) err.textContent = error.message;
        return false;
      }
      store.emit("interfaces");
      render();
      toast(done);
      return true;
    }

    host.addEventListener("click", async (event) => {
      const toggle = event.target.closest("[data-toggle]");
      if (toggle) {
        openId =
          openId === toggle.dataset.toggle ? null : toggle.dataset.toggle;
        render();
        return host
          .querySelector(`[data-toggle="${openId ?? toggle.dataset.toggle}"]`)
          ?.focus({ preventScroll: true });
      }
      const button = event.target.closest("[data-act]");
      if (!button) return;
      const block = button.closest("[data-if]");
      const act = button.dataset.act;
      if (act === "test")
        return runTest(kinds.find(({ id }) => id === block.dataset.if));
      if (act === "backfill-later") {
        backfillLater = true;
        return paintVector();
      }
      if (act === "backfill") {
        button.disabled = true;
        try {
          await send("/settings/data/vector/backfill");
        } catch (error) {
          button.disabled = false;
          return toast(error.message);
        }
        paintVector();
        return store.emit("interfaces-test");
      }
      if (act === "conc-up" || act === "conc-down") {
        const output = block.querySelector("[data-conc]");
        const next = Math.max(
          1,
          Math.min(8, Number(output.textContent) + (act === "conc-up" ? 1 : -1))
        );
        output.textContent = next;
        block.querySelector('[data-act="conc-down"]').disabled = next <= 1;
        block.querySelector('[data-act="conc-up"]').disabled = next >= 8;
        return;
      }
      if (act === "save-prompt") {
        const area = block.querySelector('[name="prompt"]');
        const err = block.querySelector('[data-err="prompt"]');
        if (
          !area.value.includes("{项目名}") ||
          !area.value.includes("{项目介绍}")
        ) {
          err.textContent = "提示词里要留着 {项目名} 和 {项目介绍}。";
          return area.focus();
        }
        err.textContent = "";
        button.disabled = true;
        if (!(await savePrompt(area.value, "封面提示词保存了。")))
          button.disabled = false;
        return;
      }
      if (act === "reset-prompt") {
        const old = state.interfaces.image.prompt;
        try {
          await send("/settings/data/cover/prompt/reset");
        } catch (error) {
          return toast(error.message);
        }
        store.emit("interfaces");
        render();
        return toast("封面提示词恢复成默认版了。", {
          action: "撤销",
          onAction: () => savePrompt(old, "改回你自己那一版了。"),
        });
      }
      if (act === "test-cover") {
        button.disabled = true;
        try {
          await send("/settings/data/cover/test");
        } catch (error) {
          button.disabled = false;
          return toast(error.message);
        }
        paintTest(kinds[1]);
        store.emit("interfaces-test");
      }
    });

    render();
    return {
      refresh(topics) {
        // 测试生成在后台跑：问到新进度时只换测试那一格，正在填的表单不动
        if (!topics.has("background")) return;
        paintTest(kinds[1]);
        paintVector();
      },
    };
  },
};
