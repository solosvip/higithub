# HiGitHub

把 GitHub 项目收藏下来，用 AI 整理成便于搜索和回顾的个人项目库。

支持粘贴公开仓库链接、批量导入 GitHub Stars、生成中文介绍和分类标签、搜索筛选、归档、封面生成与业务数据导出。可供个人使用，也支持多人分别管理自己的收藏和 AI 配置。

## 用 Docker 启动

需要 Git、Docker 和 Docker Compose。

```bash
git clone https://github.com/solosvip/higithub.git
cd higithub
cp .env.example .env
```

先按下面的说明配置 GitHub 登录，填写 `.env`，然后启动：

```bash
docker compose up --build -d
```

默认访问地址为 `http://127.0.0.1:8785`。如果部署到服务器，请把 `APP_BASE_URL` 改为实际访问网址，并通过你自己的 HTTPS 反向代理提供访问。

### 配置 GitHub 登录

在自己的 GitHub 账号下[创建 OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)，获取 Client ID 和 Client Secret。

| OAuth App 字段             | 本机 Docker 示例                             |
| -------------------------- | -------------------------------------------- |
| Application name           | `HiGitHub`，也可使用自己的实例名称           |
| Homepage URL               | `http://127.0.0.1:8785`                      |
| Authorization callback URL | `http://127.0.0.1:8785/auth/github/callback` |

部署到其他地址时，把示例网址换成自己的 `APP_BASE_URL`；回调地址为该网址加 `/auth/github/callback`。

### 填写环境变量

| 变量                   | 用途                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| `APP_BASE_URL`         | 浏览器实际访问的网址，与 OAuth App 中填写的地址对应                  |
| `GITHUB_CLIENT_ID`     | 自己创建的 OAuth App 的 Client ID                                    |
| `GITHUB_CLIENT_SECRET` | 自己创建的 OAuth App 的 Client Secret                                |
| `GITHUB_ALLOWED_LOGIN` | 可选，建议填写：站主的 GitHub 用户名，效果见下文“首次登录与 AI 设置” |
| `SESSION_SECRET`       | 至少 32 个字符的随机密钥；可用 `openssl rand -hex 32` 生成           |

`.env.example` 还包含时区、Docker 端口、数据目录、备份目录、镜像与可选代理的设置，按需要填写即可。`TZ` 默认为 `UTC`，也用于确定每日备份的日期；需要其他时区时自行设置。

保管好 `.env` 和 `SESSION_SECRET`。后者还用于加密已保存的登录令牌和 API 密钥，迁移数据时应一起迁移。不要把 `.env`、数据库或备份提交到代码仓库。

### 首次登录与 AI 设置

站主是谁、别人能不能注册，取决于有没有填 `GITHUB_ALLOWED_LOGIN`：

- **填了**：只有这个 GitHub 账号（不区分大小写）能成为首位站主。站主本人登录之前，其他账号登录会被拒绝并看到原因说明。站主产生后注册默认关闭，需要时由站主在设置的“账号和朋友”中开放。
- **留空**：第一位登录的用户成为站主，默认允许新用户注册。站点一上线请立刻自己登录，再决定是否在设置的“账号和朋友”中关闭注册——否则先到的陌生人会成为站主。

这条规则只对还没有站主的新站点生效。已经有站主的站点，升级或修改这一项都不会改变站主、注册开关和现有用户的登录。从旧版单人库升级时必须填写，原有收藏会归到这个账号名下，站主首次登录时认领；留空则拒绝启动并提示补上。

登录后，在设置的“接口”里填写兼容 OpenAI 接口的 AI 服务地址、模型和 API 密钥。封面生图使用单独的配置，服务需支持图像生成接口 `/images/generations`。封面固定是 2:1 的横图，应用每次都会要求 2:1，请选择支持 2:1 的生图模型；模型不支持时服务商会报错，“测试生成”会原样显示它的话，换一个支持的模型即可。分辨率、质量等其他参数默认由服务商决定，需要时在“生图”接口的“额外参数”里按 JSON 填写，例如 `{"resolution":"1k","quality":"high"}`；服务商只认像素写法时，可以写 `{"size":"2048x1024"}` 改掉默认的 2:1。取得图片后由应用压缩成统一规格。两者均需使用自己的服务账号，实际调用费用由相应服务商收取。

“接口”里还有一组选填的向量接口，支持 OpenAI 兼容的 `/embeddings`，也支持 Gemini：接口地址填 `https://generativelanguage.googleapis.com/v1beta`，模型填 `gemini-embedding-2`，密钥用 Google AI Studio 里的。中转站的地址以 `/v1beta` 结尾时，同样按 Gemini 的写法调用。填了以后，搜索会在原有结果后面补上意思相近的项目；不填不影响使用。向量存在应用自己的 SQLite 里，不需要另装向量数据库。

未配置 AI 时可以启动网站并登录；自动整理和 Stars 导入需要先完成 AI 配置。用户各自维护自己的 AI 配置；收藏默认向同站其他已登录用户分享，可以在设置的“账号和朋友”改为只有自己可见。新用户从默认分类和默认封面提示词起步（默认提示词全文见 `docs/封面提示词.md`），可在界面中各自修改；不会带入作者的收藏、分类说明、自己保存的提示词或服务配置。

## 直接用 Node.js 运行

需要 Node.js 24.15 或更高版本，以及 npm。

```bash
git clone https://github.com/solosvip/higithub.git
cd higithub
npm ci
cp .env.example .env
```

按上文配置 GitHub 登录和密钥。本机开发时，在 `.env` 中使用：

```dotenv
HOST=127.0.0.1
PORT=3000
APP_BASE_URL=http://127.0.0.1:3000
```

OAuth App 的 Homepage URL 对应 `http://127.0.0.1:3000`，回调地址对应 `http://127.0.0.1:3000/auth/github/callback`。

```bash
npm run dev
```

访问 `http://127.0.0.1:3000`。`dev` 会监听源码变化；不需要监听时使用 `npm start`。这两个命令都会自动读取项目根目录下的 `.env`。

`APP_PORT` 只控制 Docker 映射到宿主机的端口；Node.js 直接运行使用 `HOST` 和 `PORT`。

## 用脚本部署到自己的服务器（可选）

适合已经有一台装好 Docker 的服务器、想在自己电脑上用一条命令发布新版本的人。需要电脑能免密码 SSH 登录这台服务器，并装有 `gh`（GitHub 官方命令行）且已登录。

1. 在服务器上选一个目录（下文以 `/opt/hotgithub` 为例），把填好的 `.env` 放到 `/opt/hotgithub/shared/.env`。`.env` 里要写 `TZ`，不写会按 UTC 计时，每日备份的日期会差一天，脚本发现没写会拒绝部署。
2. 复制 `scripts/deploy.env.example` 为 `.local/deploy.env`，改成自己的服务器地址、目录和对外网址。`.local/` 不会进入 git。
3. 先运行 `scripts/deploy.sh --check`，只检查、不改服务器；没问题再运行 `scripts/deploy.sh`。

脚本只部署已经推送到 GitHub、检查全绿的 `main`。每次部署前先给数据库拍一张快照，存在备份目录里的 `pre-deploy-提交号.sqlite`，拍不成就不部署；这类快照不会被自动清理，需要时自己删。拉基础镜像和构建都有时限，镜像站卡住时会在动线上服务之前中止，稍后重新运行即可。新版没能健康启动、或对外网址检查没通过时，会自动换回上一版。部署后发现不对劲，运行 `scripts/deploy.sh --rollback` 换回上一版，数据库保持当前状态。

## 数据与备份

Docker 默认把数据和备份分别保存在宿主机的 `./data`、`./backups`，通过 Compose 挂载到容器；升级时应保留这两个目录及 `.env`。

Node.js 直接运行时也默认使用项目下的 `data/`、`backups/`。可通过 `DATABASE_PATH` 和 `BACKUP_DIRECTORY` 分别修改数据库文件和备份目录。

应用每天生成 SQLite 备份，自动清理超过 30 天、符合本项目命名规则的旧备份。完整数据库备份含账号及加密后的凭据，应私下保管。

设置的“备份和导出”中的 JSON 业务导出包含自己的收藏、分类、标签和导入任务，不包含登录会话、GitHub 令牌或 AI 密钥；它与数据库备份用途不同。

需要恢复数据库时，先停止应用、另存现有数据库，校验备份后再恢复，并使用备份所对应的 `SESSION_SECRET`。

Docker 部署可直接在容器中校验，把示例文件名换成 `./backups` 下实际的备份文件名：

```bash
docker compose run --rm --no-deps hotgithub npm run verify:backup -- /backups/hotgithub-YYYY-MM-DD.sqlite
```

直接用 Node.js 运行时，在项目目录执行：

```bash
npm run verify:backup -- ./backups/hotgithub-YYYY-MM-DD.sqlite
```

校验会检查 SQLite 完整性和业务数据，并显示数据数量；恢复前确认结果符合预期。

校验会逐行列出业务检查发现的所有问题。确认备份在封面功能上线前生成，且结果只列出 `covers`、`cover_tasks`、`cover_prompts` 三张表缺失时，可以继续恢复。恢复后首次启动会自动补齐这三张表，之后生成的每日备份可以通过校验。

点星时间上线前（v0.38.0 之前）生成的备份，`schema_version` 是 `6`，校验会多报一条 `schema_version 不匹配：6`。只多这一条时也可以继续恢复：恢复后首次启动会自动给收藏补上点星时间这一列，之后生成的每日备份可以通过校验。

标签表上线前生成的备份，`schema_version` 是 `7`，校验会报 `缺少业务表：usage_tags`、`缺少业务表：pending_tags` 和 `schema_version 不匹配：7`。只多这三条时可以继续恢复：恢复后首次启动会先把数据库另存一份到备份目录（`hotgithub-before-tag-table-时间.sqlite`），再建好标签表，并按固定对照表把老的用途标签换成新表里的（每条收藏最多留 4 个）；之后生成的每日备份可以通过校验。

如果还列出其他问题，先不要按上述方法恢复。封面功能上线前已经使用过 `schema_version` 为 `6` 的数据库，但更早的备份可能用的是 `5` 等旧版本。遇到 `schema_version 不匹配` 时，先用与备份匹配的应用版本在隔离环境中恢复副本，验证升级和数据后再替换现有数据库。

## 开发检查

```bash
npm run check
```

检查先跑护栏 `python3 scripts/check.py`（文档登记、规则文件、钩子登记、锁约定和护栏自己的测试；需要 Python 3.9 或更高版本），再跑本项目自己的检查 `npm run check:project`：格式、Shell 语法、类型、模块依赖、设计令牌、样式、命名和行为测试。修改设计规范后，可用 `npm run generate:tokens` 重新生成设计令牌。

`npm install` 会启用仓库自带的 git 钩子（`.githooks/`）：提交前检查暂存改动的行数、行宽和密钥，再自动排版并跑上面那几项检查；不能在 `main` 上提交、不能推送到 `main`，改动请开分支、提 PR。行数规则：超过 500 行的源码文件只许变短，新文件不超过 900 行；数字在 `scripts/guard/guard.json`。规则启用前就超过 500 行的旧文件暂时不查，名单在同一个文件的 `skip_paths`，拆完一个划掉一个。

安装 Docker 后可额外运行：

```bash
npm run test:container
```

`npm run test:live` 会访问真实 GitHub 和 AI 服务，需要另行提供 `LIVE_TEST_GITHUB_TOKEN`、`AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`，并可能产生 AI 调用费用。

GitHub Actions 在每个 PR 和每次推 `main` 时自动运行护栏检查（行数、行宽、密钥逐个提交查）、代码检查和容器验收，无需提供部署密钥或 AI API 密钥。

## 许可证

Copyright © 2026 solosvip.

本项目采用 [Apache License 2.0](LICENSE)，允许在遵守协议的前提下使用、修改、分发及商业使用。分发时须附带许可证、保留适用的版权和归属声明，并在修改过的文件中注明修改。

第三方依赖仍适用各自的许可证。本项目按“现状”提供，不作任何明示或默示保证，详见许可证全文。
