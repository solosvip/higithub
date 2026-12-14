// 设置里的「接口」：基础分析接口、生图接口、封面提示词
import { CoverError, maxCoverPromptLength } from "../../covers/index.ts";
import type { RepositorySnapshot } from "../../github/index.ts";
import { readForm, sendHtml, sendJson } from "./http.ts";
import { organizeRepository } from "./organize.ts";
import { renderStatusPage } from "./page-shell.ts";
import type { RequestContext } from "./request-context.ts";

/** 设置里的「接口」：基础分析接口、生图接口、封面提示词；不归它管的返回 false */
export async function interfaceRoutes(
  context: RequestContext
): Promise<boolean> {
  const {
    request,
    response,
    options,
    pathname,
    authentication,
    covers,
    coverTests,
    renderLogin,
    user,
    appUser,
    catalog,
    wantsJson,
    settingsChanged,
    settingsRefused,
  } = context;

  if (request.method === "POST" && pathname === "/settings/data/ai") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    const baseUrl = form.get("baseUrl")?.trim() ?? "";
    const model = form.get("model")?.trim() ?? "";
    try {
      authentication.saveAiConfiguration(appUser().id, {
        baseUrl: serviceUrl(baseUrl),
        model,
        ...(form.get("apiKey") ? { apiKey: form.get("apiKey") as string } : {}),
      });
      settingsChanged("interfaces");
    } catch (error) {
      settingsRefused(
        400,
        error instanceof Error ? error.message : "基础分析接口保存失败"
      );
    }
    return true;
  }

  if (request.method === "POST" && pathname === "/settings/data/cover") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const form = await readForm(request);
    const imageForm = {
      baseUrl: form.get("baseUrl")?.trim() ?? "",
      model: form.get("model")?.trim() ?? "",
      concurrency: form.get("concurrency")?.trim() ?? "",
      extraParameters: form.get("extraParameters") ?? "",
    };
    try {
      authentication.saveImageConfiguration(appUser().id, {
        baseUrl: serviceUrl(imageForm.baseUrl),
        model: imageForm.model,
        ...(form.get("apiKey") ? { apiKey: form.get("apiKey") as string } : {}),
        concurrency: Number(imageForm.concurrency),
        extraParameters: imageForm.extraParameters,
      });
      // 配置改了，上一次的测试结果已经说明不了什么
      coverTests.clear(appUser().id);
      settingsChanged("interfaces");
    } catch (error) {
      settingsRefused(
        400,
        error instanceof Error ? error.message : "生图接口保存失败"
      );
    }
    return true;
  }

  // 封面提示词：存了以后，重新生成封面和测试生成都按这份画
  if (request.method === "POST" && pathname === "/settings/data/cover/prompt") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    try {
      // 中文提交时一个字约占 9 个字节，写满 4000 字要三十几 KB，普通表单的上限装不下
      const prompt =
        (
          await readForm(
            request,
            64 * 1_024,
            `提示词太长了，最多 ${maxCoverPromptLength} 字`
          )
        ).get("prompt") ?? "";
      covers.savePromptTemplate(appUser().id, prompt);
    } catch (error) {
      if (!(error instanceof CoverError)) throw error;
      // 页面上框里刚写的还留着，改一下就能再存
      settingsRefused(400, error.message);
      return true;
    }
    settingsChanged("interfaces");
    return true;
  }

  if (
    request.method === "POST" &&
    pathname === "/settings/data/cover/prompt/reset"
  ) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    covers.resetPromptTemplate(appUser().id);
    settingsChanged("interfaces");
    return true;
  }

  // 测试生成在后台跑，页面回到设置页的封面生成一栏，生成期间自动刷新
  if (request.method === "POST" && pathname === "/settings/data/cover/test") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const configuration = authentication.getImageConfiguration(appUser().id);
    if (configuration) {
      coverTests.start(
        appUser().id,
        configuration,
        covers.promptTemplate(appUser().id)
      );
    }
    settingsChanged("interfaces");
    return true;
  }

  if (request.method === "POST" && pathname === "/settings/data/ai/test") {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const startedAt = Date.now();
    let testResult: { ok: boolean; message: string };
    try {
      await organizeRepository(
        {
          options,
          authentication,
          accountId: appUser().id,
          catalog: catalog(),
        },
        aiProbeRepository
      );
      const seconds = Math.round((Date.now() - startedAt) / 1_000);
      testResult = { ok: true, message: `可用，这次整理用了 ${seconds} 秒` };
    } catch (error) {
      testResult = {
        ok: false,
        message: error instanceof Error ? error.message : "测试失败",
      };
    }
    if (wantsJson) {
      sendJson(response, 200, { test: testResult });
      return true;
    }
    sendHtml(
      response,
      testResult.ok ? 200 : 502,
      renderStatusPage(
        testResult.ok ? "基础分析接口能用" : "基础分析接口没通",
        testResult.message
      )
    );
    return true;
  }

  return false;
}

// 「测试这套配置」用的样本。走的就是导入时那条整理路径，所以它既能验出密钥、
// 地址、模型对不对，也能顺带量出真实一条要跑多久。
const aiProbeRepository: RepositorySnapshot = {
  id: 0,
  owner: "hotgithub",
  name: "ai-configuration-probe",
  fullName: "hotgithub/ai-configuration-probe",
  canonicalUrl: "https://github.com/hotgithub/ai-configuration-probe",
  description: "用来确认 AI 配置是否可用的样本仓库",
  topics: ["cli", "testing"],
  primaryLanguage: "TypeScript",
  license: { name: "MIT License", spdxId: "MIT" },
  stars: 128,
  archived: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  readme:
    "# ai-configuration-probe\n\n一个命令行小工具，把项目的 README 读进来，按固定格式输出一段中文摘要，方便在终端里快速判断这个项目值不值得看。支持批量处理目录，也支持从标准输入读取。",
};

/** 接口地址：只收 http 和 https、不带账号密码，去掉末尾的斜杠 */
function serviceUrl(input: string): string {
  const invalid = new Error("接口地址必须是有效的 HTTP 或 HTTPS 地址");
  if (!URL.canParse(input.trim())) throw invalid;
  const url = new URL(input.trim());
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw invalid;
  }
  return url.toString().replace(/\/$/u, "");
}
