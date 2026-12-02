# 工单系统：本地 Markdown

本项目维护者的规格和工单统一存放在本机 `.scratch/`。该目录已在 `.gitignore` 中，不会上传，别人看不到。其他人报 bug、提建议请开 GitHub Issue；维护者需要施工时，把它整理成本机工单，并在工单里记下 Issue 链接。

## 存放约定

- 每个功能一个目录：`.scratch/<功能短名>/`
- 规格文件：`.scratch/<功能短名>/spec.md`
- 实施工单：每单一个文件，存放在 `.scratch/<功能短名>/issues/<NN>-<工单短名>.md`
- 工单从 `01` 开始按依赖顺序编号，禁止把全部工单合并成一个文件
- 分诊状态写在工单顶部附近的 `Status:` 行，状态名称见 `triage-labels.md`
- 评论和讨论历史追加到文件底部的 `## Comments` 章节

## 当 skill 要求“发布到工单系统”

在 `.scratch/<功能短名>/` 下创建对应文件；目录不存在时一并创建。

## 当 skill 要求“读取相关工单”

读取用户给出的文件路径或工单编号对应的文件。

## Wayfinding 操作

供 `matt-11-wayfinder` 使用。一张地图对应一个地图文件，每张决策工单对应一个子文件。

- 地图：`.scratch/<事项>/map.md`
- 子工单：`.scratch/<事项>/issues/NN-<短名>.md`
- 子工单用 `Type:` 记录类型：`research`、`prototype`、`grilling`、`task`
- 子工单用 `Status:` 记录执行状态：`claimed`、`resolved`
- 阻塞关系：顶部写 `Blocked by: NN, NN`
- 前沿工单：扫描 `issues/`，取编号最小的未解决、未阻塞、未领取工单
- 领取：开始工作前把 `Status:` 改为 `claimed`
- 完成：在 `## Answer` 下写答案，把状态改为 `resolved`，再向地图的 Decisions-so-far 追加摘要和链接
