# 待办

更新于 2026-12-28。按「先做的排前面」分组；每条写清楚是什么、为什么、动哪里。做完就删行。

## 一、等后台任务回来就要做的

后台有两个子代理在跑：一个在补快照瘦身的运行时测试（占着 `packages/core/test`），一个在写输入框状态统一的 spec。它们回来之前不要动测试目录。

- [ ] 补测试的子代理回来后：抽查它的报告，确认没有把主干的既有失败算成自己的；提交它的改动。
- [ ] 写 spec 的子代理回来后：核对 `docs/Iterations/composer-state-unify/spec.md`，把「待负责人确认」那节拿给负责人定。
- [ ] `packages/core/test/architecture` 下三个守卫测试把 `apps/desktop` 的路径写死了，桌面端删除后会失败：`runtime-contract.test.ts`、`store-not-exposed.test.ts`、`constructor-form.test.ts`。改成只扫 `apps/mobile`。
- [ ] 上面三件做完后推送。目前已提交未推送的有：桌面端移除（`7e1e3f9bb`）及之后的文档提交。

## 二、清理「名字叫管理器、其实是转发壳」

负责人已同意删除。共同的改法：删掉文件；`api/registry/core-rows.ts` 里去掉 import、`CORE_SCOPE_KEYS` 里的一项、登记行；`api/registry/core-set.port.ts` 里去掉类型；`test/registry/core-rows.test.ts` 的期望同步。

- [ ] 删 `SessionFilesManager`（`internal/domain/manager/message/session-files.manager.ts`）。它只有一个静态方法，原样转给 `VfsRoots.sessionWorkplace`。测试里 `message/rollback-unified.test.ts`、`vfs/file-history.test.ts`、`vfs-migration-verify.perf.ts` 的调用改成直接用 `VfsRoots`。
- [ ] 置位（把对话起点钉到某条消息）收成消息管理器上的一个方法，删掉 `MessageFloorOps`（`message-floor-compensation.manager.ts`）和 `MessageTranscriptEffectsManager`（`message-transcript-effects.manager.ts`）。保留的部分：锚点必须属于本会话且是用户消息；取会话最大序号；序号 1 到锚点前一条设隐藏，锚点到最后一条设可见；事务提交后清该会话的 `file_cache`，失败只记日志。**两次隐藏更新放进同一个数据库事务**。现有实现用「协调写」给每步配反向操作，其中「显示后缀」的反向操作写成了「把后缀全部隐藏」，往下挪置位时若清缓存失败并触发回滚，会让整个会话没有可见消息；清缓存只是缓存，不值得为它做补偿。服务（`api/service/message/impl/message-transcript-effects.service.ts`）改成直接调消息管理器。
- [ ] 再看到同类的壳继续往这里加。

## 三、输入框状态统一（草稿与批注合并持久化）

方案在 `docs/Iterations/composer-state-unify/prd.md`，spec 在后台生成中。

- [ ] 负责人看过 spec 后拍板，然后实现。
- [ ] 顺带删掉 session kkv 的 `user_vfs_pending` 域：核心包里已经没有任何写方。
- [ ] 顺带删掉 `SESSION_KKV_COMPOSER_STATUS_DOMAINS`：回滚管理器靠它知道要清哪两个域，改由各域的主人自己清。

## 四、需要实机验证的

- [ ] 快照瘦身（`9937302a1`）的老库升级：装一个旧版本的库升级上来；真跑几轮对话；删一个文件再回滚，确认文件不复活；在「数据配置 → 数据清理」跑一次版本清理，确认回滚结果没变；确认回滚失败的提示正常。必须走 Metro 开发服务器的标准流程，禁止卸载应用或清数据。

## 五、桌面端移除留下的可选清理

桌面端完整代码在分支 `archive-version-2-beta`（`1247e7e4f`）。

- [ ] `assets/desktop.png` 已经没有人引用。
- [ ] `@novel-master/tdbc-driver-rn` 是个不存在的包，但 `.github/workflows/release.yml`、`android-nightly.yml`、`apps/mobile/README.md`、`docs/monorepo.md` 里还提到它。
- [ ] 核心源码里几处 `nm-style: keep-public` 注释把 `apps/desktop` 写成唯一的生产调用方（`run-agent-turn.service.ts`、`annotate-draft.service.ts`、`create-s3-object-storage.ts`），桌面端没了之后这些理由过期了，对应的导出要重新判断还要不要公开。
- [ ] `node_modules/@novel-master` 下指向已删目录的链接还在，下次完整 `npm install` 会清掉。
- [ ] 技能文档里其余提到「桌面端」的句子：`novel-master-mobile-guide`、`novel-master-changelog`；`nm-tmp-rule` 里举例用的桌面端处理器路径。

## 六、等负责人定的

- [ ] `truncateFrom`（只删对话、不动文件）保留着但界面上没有入口，要不要给一个入口。
- [ ] 回滚的备选实现「文件条目不真删、查询时关联版本表按状态过滤」做不做（`rewindTo` 上的 TODO）。
- [ ] `AppErrorOps` 两条既有的 `INLINE_CANDIDATE`。
- [ ] `ModelPort.queryEstimatorById` 这个单列读口要不要留。
- [ ] 公式本体有两份，要不要合并。
- [ ] 消息发号能不能改成一条 `INSERT`。

## 七、测试报错清零

目标：核心包和手机端的测试跑完是 0 失败；类型检查是 0 错误。按「先让人能跑、再让它是绿的、最后守住绿」三步走。

- [x] 底账已拿到（2026-12-28 全量跑一次）：核心包 **449 个文件、3386 条用例，通过 3057，失败 329**。失败集中在下面几类里，按类清，不用一个文件一个文件啃：
  - **夹具没配模型**（最大的一类，估计上百条）：很多测试用真实会话追加 `assistant` 消息，而夹具里的默认智能体没有 `model`，`MessageManager.append` 现在要求能解析出模型，于是报 `agent model not set` / `AGENT_MODEL_NOT_SET`。涉及 `agent/`、`chat/chat.services`、`provider/`、`service/agent/`、`service/chat/`、`usage/`、`prompt/`、`session-run-state/` 等大批文件。清法：给测试夹具的默认智能体配上模型（一处修，全线消），不要逐个用例去绕。
  - **断言调用了早已删除的接口**：`messages.updateContent` / `fork` / `copy` / `truncateAfter` / `queryMaxVersion` / `Random.isUuidV4`，以及旧列 `provider`、`agent_config_json` 的断言。这些测试守的功能已经不存在，逐个判断是删测试还是改成新接口。
  - **随机 UUID 断言过期**：`Random.uuid` 已是 UUIDv7，`infra/random-uuid.test.ts` 等还在按 v4 断言。
  - **协议与provider 相关**（`infra/llm-protocol/*`、`provider/*` 约 20 个文件）：多数是上面「夹具没配模型」的连带，少数是适配器接口变了。
  - **包导出**：`package-exports-t0.test.ts` 加载一个不存在的 `session-agent-config.schema.js`；`public-subpath-allowlist` 的快照过期。
  - **VFS**：`vfs-gc-trigger`（3 条）、`vfs.manager`、`sqlite-vfs-entry.repository`、`directory-nodes`。
  - **其余零散**：`db-backup` 的 WAL 导出、`tool/skill-tool`、`tool-result-formatter`、`usage-stats`、`tokenizer` 等。
- [ ] **核心包 `test/bootstrap`**（已知 24 条）：
  - `chat-message-content-blocks-v2` 迁移的 7 条：报 `table chat_message has no column named provider`，是夹具造的老库形态和迁移预期对不上。
  - 「schema 列对齐」的 4 条：`agent_config_json` 相关断言，而这一列早已经被删掉了，断言本身过期。
  - 版本基线检查 1 条：`chat_project` 配置残留加缺基线登记时，期望返回升级提示。
  - `vfs-unified-path-v1` 的 10 条：卡在「随机技能名生成连续撞名」的不变量上，是测试夹具里的随机名生成有问题，不是迁移本身有问题。
  - `seed-general-agent.test.ts`、`unified-root-row.test.ts`：导入了早已不存在的 `sqlite-message-checkpoint.repository.js`，一加载就报找不到模块。
- [ ] **手机端**：两份回滚 hook 的测试本来就有 15 项失败（mock 还在调已经不存在的 `rollbackWithDraft`）。
- [ ] **手机端类型检查**本来就有 1 条错误：`src/lib/repository/chat/impl/chat.repository.ts` 里 `"degraded"` 不在联合类型 `"primary" | "backfill"` 里。
- [ ] 上面的都清掉之后，把测试和类型检查接进 CI 当强制门禁（现在 lint 那一步是「允许红」的），防止再欠回来。
- [ ] 给 CI 加一条规则：测试失败数只能减少不能增加。

## 八、早就欠着的

- [ ] 手机端类型检查本来就有 1 条错误：`chat.repository.ts` 里 `"degraded"` 没在联合类型里。
- [ ] `file-history.service.ts` 里「UUID 没有大小顺序」的注释已经过时，UUIDv7 是有顺序的。
- [ ] Clash：`msftconnecttest.com` 被规则送进代理，导致 Windows 联网探测一直拨号失败（不影响上网，网络图标可能显示无 Internet）。在 Clash 里把这个域名设成直连。
