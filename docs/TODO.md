# 待办

更新于 2026-12-28。按「先做的排前面」分组；每条写清楚是什么、为什么、动哪里。做完就删行。

## 一、等负责人定的

- [ ] **子会话没有绑定智能体，子代理（task 工具）会零产出。** `SessionManager.createSubSession` 只建会话、不绑智能体，子会话的 `agent_id` 为空；子代理往子会话写第一条回复时，`MessageManager.append` 要求能解析出模型，于是报 `AGENT_NOT_CONFIGURED`，task 工具回 `TOOL_FAILED`。以前不报错是因为写消息不校验，智能体重构后才暴露。`test/service/agent/subsession-workspace-isolation.test.ts` 的 5 条失败就是它。修法二选一：
  - 子会话创建时继承父会话的绑定。改动最小，但子会话的消息会记在主智能体名下，用量统计算错人。
  - `runChildAgent` 开始跑的时候，把子会话绑到子代理自己的智能体定义和算出来的模型上（`run-agent-turn.service.ts` 里 `runChildAgent`）。语义正确，推荐。
- [ ] `truncateFrom`（只删对话、不动文件）保留着但界面上没有入口，要不要给一个入口。
- [ ] 回滚的备选实现「文件条目不真删、查询时关联版本表按状态过滤」做不做（`rewindTo` 上的 TODO）。
- [ ] `AppErrorOps` 两条既有的 `INLINE_CANDIDATE`。
- [ ] `ModelPort.queryEstimatorById` 这个单列读口要不要留。
- [ ] 公式本体有两份，要不要合并。
- [ ] 消息发号能不能改成一条 `INSERT`。
- [ ] `.agents/skills/nm-tmp-rule/SKILL.md` 里还有五处「两端」的说法（原指手机端加桌面端），是规则正文，要不要收敛成只说手机端。
- [ ] 仓库根目录有一个没进版本管理的散文件 `worktree`，来头不明，去留待定。

## 二、需要实机验证的

必须走 Metro 开发服务器的标准流程，禁止卸载应用或清数据。

- [ ] 输入框状态统一（`0c72a5fb6`）的老库升级：装一个带旧草稿的库升级上来，确认文本草稿和附件还在、批注为空；重启应用后草稿还在；切换会话时输入框先空后填上；回滚一条带批注的消息，确认批注回到输入框。
- [ ] 快照瘦身（`9937302a1`）的老库升级：真跑几轮对话；删一个文件再回滚，确认文件不复活；回滚到较早的一条消息，确认文件内容是当时的；在「数据配置 → 数据清理」跑一次版本清理，确认回滚结果没变；确认回滚失败的提示正常。
- [ ] 置位收进消息管理器之后（`ca647ed16`）：置位往下挪，确认整个会话恢复可见。

## 三、测试报错清零

核心包 2026-12-28 全量：**3369 条，通过 3361，失败 8**。手机端同日全量：**338 个套件、3506 条用例，全部通过**，三套类型检查 0 错误。

- [ ] 核心包剩下 8 条：
  - 子会话未绑智能体 5 条（见第一组，定了修法就能绿）。
  - `message/checkpoint performance` 里两条 P95 阈值用例（不在全量批次里）。
  - 快照相关还有 1 条待重跑确认（上次全量时内联 SQL 守卫尚未修）。
- [ ] 上面的都清掉之后，把测试和类型检查接进 CI 当强制门禁（现在 lint 那一步是「允许红」的），防止再欠回来。
- [ ] 给 CI 加一条规则：测试失败数只能减少不能增加。
- [ ] `tools/nm-style` 自己的测试 `signatures.test.mjs` 有 1 条既有失败（合成仓夹具路径和豁免条目对不上），与桌面端无关。

## 四、清理欠账

- [ ] 确认零生产消费、但撤口要连动测试目录的 6 个符号，另立一轮统一退役：登记行 `promptOrchestration`、`agentRunLifecycleService`；服务成员 `chatLinkRoute`、`setUserVfsUnifiedToolTurn`；以及 `desktopUi` 段下游、`PromptWorkplaceFileCardData` 的桶导出。对应的豁免注释已改成「待统一退役」。
- [ ] `file-history.service.ts` 里「UUID 没有大小顺序」的注释已经过时，UUIDv7 是有顺序的。
- [ ] `scripts/iife-baseline.json`、`branch-baseline.json` 等门禁基线里还有桌面端的条目，已经永不命中，重跑门禁后清掉。
- [ ] `node_modules/@novel-master` 下指向已删目录（桌面端、三个 `sksp-*` 包）的链接还在，下次完整 `npm install` 会清掉。
- [ ] Clash：`msftconnecttest.com` 被规则送进代理，导致 Windows 联网探测一直拨号失败（不影响上网，网络图标可能显示无 Internet）。在 Clash 里把这个域名设成直连。
