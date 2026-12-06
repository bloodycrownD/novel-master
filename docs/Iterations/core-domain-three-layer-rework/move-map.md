# core-domain 三层重构搬迁底账（move-map）

依据：同目录 `spec.md`（总体方案、变更点 1/3/4/5、变更点 2/6 的连带拍板）与 `spec-review-record.md`（R1-01～R2-02 全部裁决）。全部旧路径于 2026-12-06 在 `refactor/mobile` 工作区用 `find`/`ls` 逐一核实存在（domain 实测 300 个 .ts，infra 相关目录与 service 全清单同批核实）；归层判据按 spec「总体方案·归层判据」表与引用规则 R1–R6，文件内容（import 面、零 IO 与否、常量/编排性质）逐个核实过。

**本表所有路径均为相对仓库根的完整路径**（`packages/core/src/...`），可直接机械核对。「→ 拆」表示该文件按 spec 拆成多段落点。

---

## 表 a：domain 300 文件（变更点 1 + 变更点 2/3 的连带下沉）

### abort（6）→ component/abort 整体成主题；AbortError 构造下沉 infra

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/abort/logic/create-abort-error.ts | packages/core/src/infra/abort/create-abort-error.ts | infra | AbortError 全仓唯一定义处，infra（request-abort、cloud-sync-coordinator）也要引，变更点 5 拍板下沉 infra/abort（备选 common） |
| packages/core/src/domain/abort/logic/create-abort-registry.ts | packages/core/src/domain/component/abort/create-abort-registry.ts | component | spec 拍板 abort 整体成 component/abort；Map 薄工厂零 IO |
| packages/core/src/domain/abort/logic/create-abort-scope.ts | packages/core/src/domain/component/abort/create-abort-scope.ts | component | scope 三形态工厂，纯逻辑（引 model 类型与 AbortError，均向下合法） |
| packages/core/src/domain/abort/model/abort-key.ts | packages/core/src/domain/component/abort/abort-key.ts | component | key 工厂常量，随 abort 主题整体迁移（spec 整体拍板优先于常量归 model 判据） |
| packages/core/src/domain/abort/model/abort-scope.ts | packages/core/src/domain/component/abort/abort-scope.ts | component | 取消域契约（re-export errors/outcome 类型），随主题整体迁移 |
| packages/core/src/domain/abort/ports/abort-registry.port.ts | packages/core/src/domain/component/abort/abort-registry.port.ts | component | 注册表端口契约，随主题整体迁移 |

### agent（18）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/agent/logic/agent-yaml-codec.ts | packages/core/src/domain/component/agent/agent-yaml-codec.ts | component | YAML 编解码纯件，仅引 common 序列化 |
| packages/core/src/domain/agent/logic/doom-loop.ts | packages/core/src/domain/component/agent/doom-loop.ts | component | 有状态纯检测算法，零 IO 零服务协调 |
| packages/core/src/domain/agent/logic/resolve-agent-tools.ts | packages/core/src/domain/manager/agent/resolve-agent-tools.ts | manager | 值级引 FileTools（拆后 manager/tool）并承载工具策略业务规则；component 落点向上违规 |
| packages/core/src/domain/agent/logic/validate-agent-definition.ts | packages/core/src/domain/component/agent/validate-agent-definition.ts | component | 业务校验纯件（schema + policy 校验，零 IO） |
| packages/core/src/domain/agent/logic/validate-agent-tool-policy.ts | packages/core/src/domain/component/agent/validate-agent-tool-policy.ts | component | 纯校验；FileTools 引用拆后改用 model/tool 名字常量与纯名字归一化 |
| packages/core/src/domain/agent/model/agent-definition-preprocess.ts | packages/core/src/domain/model/agent/agent-definition-preprocess.ts | model | 预处理类型件；prompt 版式四件下沉后改引 model/prompt（变更点 2） |
| packages/core/src/domain/agent/model/agent-definition.schema.ts | packages/core/src/domain/model/agent/agent-definition.schema.ts | model | zod schema；被 skills/chat model 跨功能引必须留 model |
| packages/core/src/domain/agent/model/agent-definition.ts | packages/core/src/domain/model/agent/agent-definition.ts | model | 类型 |
| packages/core/src/domain/agent/model/agent-run-result.ts | packages/core/src/domain/model/agent/agent-run-result.ts | model | 类型 |
| packages/core/src/domain/agent/repositories/agent-definition.port.ts | packages/core/src/domain/repo/agent/agent-definition.port.ts | repo | 仓储端口与实现同居（变更点 1 repo 行） |
| packages/core/src/domain/agent/repositories/impl/file-based-agent-definition.repository.ts | packages/core/src/domain/repo/agent/file-based-agent-definition.repository.ts | repo | 只留 YAML 读写，VFS 服务改构造注入、编排段上移 manager/agent（变更点 3） |
| packages/core/src/domain/agent/session/agent-session.port.ts | packages/core/src/domain/model/agent/agent-session.port.ts | model | 非仓储端口契约归 model（变更点 1 model 行） |
| packages/core/src/domain/agent/session/impl/in-memory-agent-session.ts | packages/core/src/domain/component/agent/in-memory-agent-session.ts | component | AgentSession 内存测试桩，零 IO、生产零消费 |
| packages/core/src/domain/agent/stored-config-validity/assess-agent-definition-wire.ts | packages/core/src/domain/component/agent/stored-config-validity/assess-agent-definition-wire.ts | component | spec 变更点 1 表点名 stored-config-validity 纯判定归 component |
| packages/core/src/domain/agent/stored-config-validity/build-default-agent-definition.ts | packages/core/src/domain/component/agent/stored-config-validity/build-default-agent-definition.ts | component | 默认定义构造纯件 |
| packages/core/src/domain/agent/stored-config-validity/index.ts | packages/core/src/domain/component/agent/stored-config-validity/index.ts | component | 桶文件随迁；tsconfig.test 的 stored-config-validity 入口映射随此同步（变更点 7） |
| packages/core/src/domain/agent/stored-config-validity/labels.ts | packages/core/src/domain/component/agent/stored-config-validity/labels.ts | component | 标签表纯件 |
| packages/core/src/domain/agent/stored-config-validity/types.ts | packages/core/src/domain/component/agent/stored-config-validity/types.ts | component | 类型纯件 |

### character-card（3）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/character-card/logic/character-card-limits.ts | packages/core/src/domain/model/character-card/character-card-limits.ts | model | 体积闸门阈值常量集（判据「只有常量 → model」） |
| packages/core/src/domain/character-card/logic/character-card-to-md-tree.ts | packages/core/src/domain/component/character-card/character-card-to-md-tree.ts | component | md 树转换纯函数 |
| packages/core/src/domain/character-card/model/character-card.ts | packages/core/src/domain/model/character-card/character-card.ts | model | 类型 |

### chat（48）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/chat/content/format-message-cli.ts | packages/core/src/domain/component/chat/content/format-message-cli.ts | component | 纯文本格式化 |
| packages/core/src/domain/chat/content/message-body-text.ts | packages/core/src/domain/component/chat/content/message-body-text.ts | component | 纯文本提取 |
| packages/core/src/domain/chat/content/parse-message-content.ts | packages/core/src/domain/component/chat/content/parse-message-content.ts | component | content_json 严格校验解码 |
| packages/core/src/domain/chat/content/text-blocks.ts | packages/core/src/domain/component/chat/content/text-blocks.ts | component | 内容块构造器纯件 |
| packages/core/src/domain/chat/i18n/keys.ts | packages/core/src/domain/component/chat/i18n/keys.ts | component | key 契约；spec 变更点 1 表点名 i18n/keys → component |
| packages/core/src/domain/chat/logic/attachment/attach-budget.ts | packages/core/src/domain/component/chat/attachment/attach-budget.ts | component | 附件预算常量与累加器纯件 |
| packages/core/src/domain/chat/logic/attachment/attachment-scanner.ts | packages/core/src/domain/component/chat/attachment/attachment-scanner.ts | component | 正文→附件值对象纯转换 |
| packages/core/src/domain/chat/logic/attachment/attachment-xml-codec.ts | packages/core/src/domain/component/chat/attachment/attachment-xml-codec.ts | component | action XML 编解码纯件 |
| packages/core/src/domain/chat/logic/attachment/prompt-path-seen.ts | packages/core/src/domain/component/chat/attachment/prompt-path-seen.ts | component | 路径 seen 规范化纯件 |
| packages/core/src/domain/chat/logic/attachment/render-dir-attach-tree.ts | packages/core/src/domain/component/chat/attachment/render-dir-attach-tree.ts | component | depth=1 树 ASCII 渲染；SessionKkvService 仅透传兼容字段，type-only 改引 model/session-kkv |
| packages/core/src/domain/chat/logic/chat-annotate-draft-store.ts | packages/core/src/domain/manager/chat/chat-annotate-draft-store.ts | manager | spec 拍板：进程内状态容器是有状态编排件，非纯函数 |
| packages/core/src/domain/chat/logic/composer/composer-at-path.ts | packages/core/src/domain/component/chat/composer/composer-at-path.ts | component | @路径候选纯件（同主题互引合法） |
| packages/core/src/domain/chat/logic/composer/composer-chips.ts | packages/core/src/domain/component/chat/composer/composer-chips.ts | component | chip 投影纯函数 |
| packages/core/src/domain/chat/logic/composer/composer-send-policy.ts | packages/core/src/domain/component/chat/composer/composer-send-policy.ts | component | 发送门闩纯策略 |
| packages/core/src/domain/chat/logic/fork-copy-seeder.ts | packages/core/src/domain/manager/chat/fork-copy-seeder.ts | manager | spec 变更点 1 点名；自建 4 类 repo 的复制播种编排 |
| packages/core/src/domain/chat/logic/message/attachment-path.ts | packages/core/src/domain/component/chat/message/attachment-path.ts | component | 附件路径语义纯函数 |
| packages/core/src/domain/chat/logic/message/chat-message.ts | packages/core/src/domain/component/chat/message/chat-message.ts | component | ChatMessage 领域类，单条消息纯派生行为 |
| packages/core/src/domain/chat/logic/prompt/attachment-hydrator.ts | packages/core/src/domain/manager/chat/attachment-hydrator.ts | manager | 状态化 hydrate 编排；SessionKkv/Skills 契约 type-only 改引 manager 契约（变更点 3） |
| packages/core/src/domain/chat/logic/prompt/prompt-assembler.ts | packages/core/src/domain/manager/chat/prompt-assembler.ts | manager | LLM/预览/token 唯一拼装入口，协调 hydrate 与 workplace（变更点 3 同款） |
| packages/core/src/domain/chat/logic/prompt/user-message-formatter.ts | packages/core/src/domain/component/chat/prompt/user-message-formatter.ts | component | XML wrap 纯格式化 |
| packages/core/src/domain/chat/logic/resolve-chat-link-target.ts | packages/core/src/domain/component/chat/resolve-chat-link-target.ts | component | 链接目标识别纯函数 |
| packages/core/src/domain/chat/logic/skill-tool-ref.ts | packages/core/src/domain/component/chat/skill-tool-ref.ts | component | 三元组解析纯件 |
| packages/core/src/domain/chat/logic/vfs-turn/user-vfs-turn-constants.ts | packages/core/src/domain/component/chat/vfs-turn/user-vfs-turn-constants.ts | component | 落库常量 + 无状态包裹命名空间 |
| packages/core/src/domain/chat/logic/vfs-turn/user-vfs-turn-view.ts | packages/core/src/domain/component/chat/vfs-turn/user-vfs-turn-view.ts | component | 两段消息识别与视图构建纯件 |
| packages/core/src/domain/chat/model/annotate-draft.schema.ts | packages/core/src/domain/model/chat/annotate-draft.schema.ts | model | zod schema |
| packages/core/src/domain/chat/model/composer-draft.schema.ts | packages/core/src/domain/model/chat/composer-draft.schema.ts | model | zod schema |
| packages/core/src/domain/chat/model/content-block.ts | packages/core/src/domain/model/chat/content-block.ts | model | 类型 |
| packages/core/src/domain/chat/model/message-attachment.schema.ts | packages/core/src/domain/model/chat/message-attachment.schema.ts | model | zod schema |
| packages/core/src/domain/chat/model/message-metadata.ts | packages/core/src/domain/model/chat/message-metadata.ts | model | 类型/常量 |
| packages/core/src/domain/chat/model/message-usage.ts | packages/core/src/domain/model/chat/message-usage.ts | model | 类型 |
| packages/core/src/domain/chat/model/message.ts | packages/core/src/domain/model/chat/message.ts | model | ChatMessageData 类型 |
| packages/core/src/domain/chat/model/project-agent-config.schema.ts | packages/core/src/domain/model/chat/project-agent-config.schema.ts | model | zod schema（跨功能被 agent schema 引，必须留 model） |
| packages/core/src/domain/chat/model/project-agent-config.ts | packages/core/src/domain/model/chat/project-agent-config.ts | model | 类型 |
| packages/core/src/domain/chat/model/project.ts | packages/core/src/domain/model/chat/project.ts | model | 类型 |
| packages/core/src/domain/chat/model/session-agent-config.schema.ts | packages/core/src/domain/model/chat/session-agent-config.schema.ts | model | zod schema |
| packages/core/src/domain/chat/model/session-agent-config.ts | packages/core/src/domain/model/chat/session-agent-config.ts | model | 类型 |
| packages/core/src/domain/chat/model/session.ts | packages/core/src/domain/model/chat/session.ts | model | 类型 |
| packages/core/src/domain/chat/presentation/attachment-chip.ts | packages/core/src/domain/component/chat/presentation/attachment-chip.ts | component | spec 拍板 presentation 保留为 component/chat 主题子目录（通配入口所指） |
| packages/core/src/domain/chat/presentation/chip-keys.ts | packages/core/src/domain/component/chat/presentation/chip-keys.ts | component | 同上 |
| packages/core/src/domain/chat/presentation/rollback-confirm.ts | packages/core/src/domain/component/chat/presentation/rollback-confirm.ts | component | 同上 |
| packages/core/src/domain/chat/presentation/tool-summary.ts | packages/core/src/domain/component/chat/presentation/tool-summary.ts | component | 同上 |
| packages/core/src/domain/chat/repositories/impl/base-sqlite-chat-repository.ts | packages/core/src/domain/repo/chat/base-sqlite-chat-repository.ts | repo | 仓储实现基类，与实现同居 |
| packages/core/src/domain/chat/repositories/impl/sqlite-message.repository.ts | packages/core/src/domain/repo/chat/sqlite-message.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/chat/repositories/impl/sqlite-project.repository.ts | packages/core/src/domain/repo/chat/sqlite-project.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/chat/repositories/impl/sqlite-session.repository.ts | packages/core/src/domain/repo/chat/sqlite-session.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/chat/repositories/message.port.ts | packages/core/src/domain/repo/chat/message.port.ts | repo | 仓储端口与实现同居 |
| packages/core/src/domain/chat/repositories/project.port.ts | packages/core/src/domain/repo/chat/project.port.ts | repo | 同上 |
| packages/core/src/domain/chat/repositories/session.port.ts | packages/core/src/domain/repo/chat/session.port.ts | repo | 同上 |

### compaction-conditions（6）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/compaction-conditions/model/compaction-conditions.schema.ts | packages/core/src/domain/model/compaction-conditions/compaction-conditions.schema.ts | model | zod schema |
| packages/core/src/domain/compaction-conditions/model/compaction-conditions.ts | packages/core/src/domain/model/compaction-conditions/compaction-conditions.ts | model | 类型/常量 |
| packages/core/src/domain/compaction-conditions/ports/compaction-condition-trigger.port.ts | packages/core/src/domain/model/compaction-conditions/compaction-condition-trigger.port.ts | model | 触发器契约；SessionKkvService type-only 改引 model/session-kkv（变更点 3 点名） |
| packages/core/src/domain/compaction-conditions/triggers/composite-trigger.ts | packages/core/src/domain/component/compaction-conditions/composite-trigger.ts | component | 组合触发纯判定（spec 变更点 1 表 triggers → component） |
| packages/core/src/domain/compaction-conditions/triggers/token-ratio.trigger.ts | packages/core/src/domain/manager/compaction-conditions/token-ratio.trigger.ts | manager | 值级引 manager/tokenizer 的 CurrentPromptTokens，component 落点向上违规 |
| packages/core/src/domain/compaction-conditions/triggers/visible-floor.trigger.ts | packages/core/src/domain/component/compaction-conditions/visible-floor.trigger.ts | component | 可见下限纯判定 |

### depth（2）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/depth/logic/depth-slice.ts | packages/core/src/domain/component/depth/depth-slice.ts | component | 纯切片计算，零 import |
| packages/core/src/domain/depth/logic/resolve-hide-message-range.ts | packages/core/src/domain/manager/depth/resolve-hide-message-range.ts | manager | 值级引 component/chat 的 ChatMessage 领域类，component 落点撞 R2 跨主题禁引 |

### events（1）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/events/model/event-types.ts | packages/core/src/domain/model/events/event-types.ts | model | 事件名常量契约（桌面事件生成脚本按此路径同步，变更点 7） |

### feature-flags（1）→ 离开 domain

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/feature-flags/user-vfs-unified-tool-turn.ts | packages/core/src/infra/config/user-vfs-unified-tool-turn.ts | infra | 读 process.env 的开关机制件，spec 拍板不属 domain |

### format（4）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/format/format-stream-metrics-line.ts | packages/core/src/domain/component/format/format-stream-metrics-line.ts | component | 指标行格式化纯件 |
| packages/core/src/domain/format/sliding-token-rate.ts | packages/core/src/domain/component/common/sliding-token-rate.ts | component | spec 共用清单点名「速率滑窗」进 common |
| packages/core/src/domain/format/stream-final-rate.ts | packages/core/src/domain/component/format/stream-final-rate.ts | component | 收尾速率纯计算，单功能消费 |
| packages/core/src/domain/format/stream-token-anchor.ts | packages/core/src/domain/component/format/stream-token-anchor.ts | component | token 锚点纯件，单功能消费 |

### kkv（4）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/kkv/model/kkv-entry.ts | packages/core/src/domain/model/kkv/kkv-entry.ts | model | 类型 |
| packages/core/src/domain/kkv/ports/kkv-reader.port.ts | packages/core/src/domain/model/kkv/kkv-reader.port.ts | model | 读契约（manager 消费方引它的下沉类型，如 search-config） |
| packages/core/src/domain/kkv/repositories/impl/sqlite-kkv.repository.ts | packages/core/src/domain/repo/kkv/sqlite-kkv.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/kkv/repositories/kkv.port.ts | packages/core/src/domain/repo/kkv/kkv.port.ts | repo | 仓储端口与实现同居 |

### maintenance（8）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/maintenance/index.ts | packages/core/src/domain/manager/maintenance/index.ts | manager | 任务装配桶（registry 的 Map 在此组装） |
| packages/core/src/domain/maintenance/maintenance-registry.ts | packages/core/src/infra/task-scheduler/maintenance-registry.ts → 拆（任务装配段 → packages/core/src/domain/manager/maintenance） | infra | spec 变更点 1 拍板：调度机制归 infra/task-scheduler，任务装配归 manager |
| packages/core/src/domain/maintenance/tasks/blob-gc.ts | packages/core/src/domain/manager/maintenance/blob-gc.ts | manager | 任务编排（spec 点名 tasks/* → manager） |
| packages/core/src/domain/maintenance/tasks/checkpoint-backfill.ts | packages/core/src/domain/manager/maintenance/checkpoint-backfill.ts | manager | 任务编排 |
| packages/core/src/domain/maintenance/tasks/checkpoint-record-gc.ts | packages/core/src/domain/manager/maintenance/checkpoint-record-gc.ts | manager | 任务编排 |
| packages/core/src/domain/maintenance/tasks/file-cache-gc.ts | packages/core/src/domain/manager/maintenance/file-cache-gc.ts | manager | 任务编排 |
| packages/core/src/domain/maintenance/tasks/purge-deleted.ts | packages/core/src/domain/manager/maintenance/purge-deleted.ts | manager | 任务编排；4 个 service 工厂引用改 manager/repo 注入（变更点 3） |
| packages/core/src/domain/maintenance/tasks/version-cleanup.ts | packages/core/src/domain/manager/maintenance/version-cleanup.ts → 拆（超限版本挑选算法段 → packages/core/src/domain/component） | manager | spec 拆分拍板：IO 编排留 manager、挑选算法进 component；保留上限改任务参数传入（变更点 3） |

### mcp（11）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/mcp/logic/classify-mcp-failure.ts | packages/core/src/domain/component/mcp/classify-mcp-failure.ts | component | 失败分类纯判定 |
| packages/core/src/domain/mcp/logic/parse-mcp-server-config.ts | packages/core/src/domain/component/mcp/parse-mcp-server-config.ts | component | 配置归一解析纯件 |
| packages/core/src/domain/mcp/logic/rename-mcp-server.ts | packages/core/src/domain/manager/mcp/rename-mcp-server.ts | manager | rename + 回滚链编排，协调 config store |
| packages/core/src/domain/mcp/logic/render-mcp-tool-result.ts | packages/core/src/domain/component/mcp/render-mcp-tool-result.ts | component | 结果渲染纯件 |
| packages/core/src/domain/mcp/logic/slugify-mcp-tool-name.ts | packages/core/src/domain/component/mcp/slugify-mcp-tool-name.ts | component | slug 纯函数 |
| packages/core/src/domain/mcp/logic/to-nm-tool.ts | packages/core/src/domain/manager/mcp/to-nm-tool.ts | manager | 工具适配装配：run 委托连接管理器，引 manager/tool 的 OverflowSink 与 builtin-tool-context |
| packages/core/src/domain/mcp/model/mcp-failure.ts | packages/core/src/domain/model/mcp/mcp-failure.ts | model | 类型 |
| packages/core/src/domain/mcp/model/mcp-server-config.ts | packages/core/src/domain/model/mcp/mcp-server-config.ts | model | 类型 |
| packages/core/src/domain/mcp/model/mcp-tool-snapshot.ts | packages/core/src/domain/model/mcp/mcp-tool-snapshot.ts | model | 类型 |
| packages/core/src/domain/mcp/ports/mcp-config-store.port.ts | packages/core/src/domain/model/mcp/mcp-config-store.port.ts | model | 存储端口契约（实现归 repo/mcp，契约归 model，向下引合法） |
| packages/core/src/domain/mcp/ports/mcp-connection.port.ts | packages/core/src/domain/model/mcp/mcp-connection.port.ts | model | 连接端口契约（实现 create-mcp-connection-manager 归 manager） |

### message-checkpoint（17）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/message-checkpoint/logic/backfill-baseline-checkpoints.ts | packages/core/src/domain/manager/message-checkpoint/backfill-baseline-checkpoints.ts | manager | 协调 checkpoint + message 两 repo（端口注入编排） |
| packages/core/src/domain/message-checkpoint/logic/backfill-missing-revision.ts | packages/core/src/domain/manager/message-checkpoint/backfill-missing-revision.ts | manager | 协调 content-store + entry + revision 三端口；backfill 三段式成员（变更点 4） |
| packages/core/src/domain/message-checkpoint/logic/checkpoint-payload.ts | packages/core/src/domain/component/message-checkpoint/checkpoint-payload.ts | component | spec 变更点 2 拍板编解码函数留 component；CheckpointPayloadRecord 类型拆下沉 model/message-checkpoint |
| packages/core/src/domain/message-checkpoint/logic/detect-missing-revisions.ts | packages/core/src/domain/manager/message-checkpoint/detect-missing-revisions.ts | manager | 回滚状态机缺失探测（对注入 deps 的编排） |
| packages/core/src/domain/message-checkpoint/logic/ensure-directory-chain.ts | packages/core/src/domain/manager/message-checkpoint/ensure-directory-chain.ts | manager | restore 前目录链重建编排（VfsMove + VfsRestorePort） |
| packages/core/src/domain/message-checkpoint/logic/list-session-files.ts | packages/core/src/domain/manager/message-checkpoint/list-session-files.ts | manager | live heads 查询 + 路径换算，capture/回滚共用编排 |
| packages/core/src/domain/message-checkpoint/logic/resolve-rollback-anchor.ts | packages/core/src/domain/component/message-checkpoint/resolve-rollback-anchor.ts | component | 锚点解析纯件（仅引 chat model 类型） |
| packages/core/src/domain/message-checkpoint/logic/resolve-target-tree.ts | packages/core/src/domain/manager/message-checkpoint/resolve-target-tree.ts | manager | 协调 SessionFiles + checkpoint repo |
| packages/core/src/domain/message-checkpoint/logic/restore-path-model.ts | packages/core/src/domain/manager/message-checkpoint/restore-path-model.ts | manager | restore 契约类型：deps 成员引 repo 端口，model 落点会向上违规（R2-01 同款裁决） |
| packages/core/src/domain/message-checkpoint/logic/restore-path.ts | packages/core/src/domain/manager/message-checkpoint/restore-path.ts | manager | 现造 content-store + 回补/复活/目录链编排 |
| packages/core/src/domain/message-checkpoint/logic/revive-deleted-entry.ts | packages/core/src/domain/manager/message-checkpoint/revive-deleted-entry.ts | manager | 墓碑复活编排 |
| packages/core/src/domain/message-checkpoint/logic/rollback-error-guards.ts | packages/core/src/domain/component/message-checkpoint/rollback-error-guards.ts | component | 纯错误判定，零 import |
| packages/core/src/domain/message-checkpoint/logic/truncate-tail-in-transaction.ts | packages/core/src/domain/manager/message-checkpoint/truncate-tail-in-transaction.ts | manager | 事务内截断编排（message + session-kkv repo） |
| packages/core/src/domain/message-checkpoint/model/checkpoint-repo-deps.ts | packages/core/src/domain/model/message-checkpoint/checkpoint-repo-deps.ts | model | 依赖类型 |
| packages/core/src/domain/message-checkpoint/model/message-checkpoint.ts | packages/core/src/domain/model/message-checkpoint/message-checkpoint.ts | model | 类型（含下沉同居的 CheckpointPayloadRecord） |
| packages/core/src/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.ts | packages/core/src/domain/repo/message-checkpoint/sqlite-message-checkpoint.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/message-checkpoint/repositories/message-checkpoint.port.ts | packages/core/src/domain/repo/message-checkpoint/message-checkpoint.port.ts | repo | 仓储端口同居；被引类型改引 model 下沉件（变更点 2） |

### prompt（9）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/prompt/logic/agent-prompt-layout-wire.ts | packages/core/src/domain/model/prompt/agent-prompt-layout-wire.ts | model | 变更点 2 拍板：版式四件下沉 model/prompt（闭合依赖集零 IO，agent schema 必须留 model） |
| packages/core/src/domain/prompt/logic/validate-agent-prompt-layout.ts | packages/core/src/domain/model/prompt/validate-agent-prompt-layout.ts | model | 同上四件之二 |
| packages/core/src/domain/prompt/logic/normalize-agent-prompt-layout.ts | packages/core/src/domain/model/prompt/normalize-agent-prompt-layout.ts | model | 同上四件之三 |
| packages/core/src/domain/prompt/logic/validate-dynamic-macros.ts | packages/core/src/domain/model/prompt/validate-dynamic-macros.ts | model | 同上四件之四（零 import 纯校验） |
| packages/core/src/domain/prompt/logic/expand-dynamic-macros.ts | packages/core/src/domain/manager/prompt/expand-dynamic-macros.ts | manager | 注入 WorkplaceService 实时展开宏；type-only 改引 manager 契约（变更点 3） |
| packages/core/src/domain/prompt/logic/message-body.ts | （删除，不迁移） | — | 7 行跨功能转发桶，消费方改引 chat 源（spec 拍板删除） |
| packages/core/src/domain/prompt/logic/normalize-for-llm-export.ts | packages/core/src/domain/manager/prompt/normalize-for-llm-export.ts | manager | 跨主题取件（引 component/chat 纯件），component/prompt 落点撞 R2 |
| packages/core/src/domain/prompt/model/agent-prompt-layout.ts | packages/core/src/domain/model/prompt/agent-prompt-layout.ts | model | 类型 |
| packages/core/src/domain/prompt/model/prompt-render-context.ts | packages/core/src/domain/model/prompt/prompt-render-context.ts | model | 渲染上下文契约（被 manager/tokenizer 与驱动包消费）；WorkplaceService type-only 改引下沉 model/workplace 的契约 |

### provider（33）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/provider/logic/application-model-id.ts | packages/core/src/domain/component/provider/application-model-id.ts | component | 零 import 纯函数 |
| packages/core/src/domain/provider/logic/assert-saved-model-uuid.ts | packages/core/src/domain/manager/provider/assert-saved-model-uuid.ts | manager | assert 段接收 SavedModelRepository 查行存在（协调 repo）；被 persistent-state 值级引，service→manager 引用 R5 合法 |
| packages/core/src/domain/provider/logic/builtin-providers.ts | packages/core/src/domain/model/provider/builtin-providers.ts | model | 内置服务商常量表（协议映射常量，判据「常量 → model」） |
| packages/core/src/domain/provider/logic/find-saved-model-references.ts | packages/core/src/domain/component/provider/find-saved-model-references.ts → 拆（扫描段 → packages/core/src/domain/manager/provider） | component | spec 变更点 1 拍板：纯解析段留 component、SQL 扫描段进 manager；workspace-state-keys 常量下沉 model（变更点 3） |
| packages/core/src/domain/provider/logic/format-saved-model-display-name.ts | packages/core/src/domain/model/provider/format-saved-model-display-name.ts | model | 变更点 2 拍板：SavedModelDisplayName 零依赖纯格式化下沉 |
| packages/core/src/domain/provider/logic/infer-llm-protocol-from-model-id.ts | packages/core/src/domain/manager/provider/infer-llm-protocol-from-model-id.ts | manager | fromSavedModelId 接收 repo Pick 查库推断（协调 repo） |
| packages/core/src/domain/provider/logic/provider-identity-repair.ts | packages/core/src/domain/manager/provider/provider-identity-repair.ts | manager | 身份修复编排（repo + SecretStore + IntegrityRepairOperation，类型下沉 model 后改引） |
| packages/core/src/domain/provider/logic/resolve-provider-api-key.ts | packages/core/src/domain/manager/provider/resolve-provider-api-key.ts | manager | API key 解析编排（SecretStore 注入） |
| packages/core/src/domain/provider/logic/resolve-thinking-wire.ts | packages/core/src/domain/component/provider/resolve-thinking-wire.ts | component | 采样参数 → wire 纯映射 |
| packages/core/src/domain/provider/logic/thinking-level-presets.ts | packages/core/src/domain/model/provider/thinking-level-presets.ts | model | 思考级别预设常量表（仅引 model 类型） |
| packages/core/src/domain/provider/model/default-saved-model-settings.ts | packages/core/src/domain/manager/provider/default-saved-model-settings.ts | manager | 变更点 2 拍板上移（引 component/tokenizer seed 走 R1；消费方仅 public/provider 与 provider-model.service） |
| packages/core/src/domain/provider/model/model-sampling-params.schema.ts | packages/core/src/domain/model/provider/model-sampling-params.schema.ts | model | zod schema |
| packages/core/src/domain/provider/model/model-sampling-params.ts | packages/core/src/domain/model/provider/model-sampling-params.ts | model | 类型 |
| packages/core/src/domain/provider/model/model-suggestion-cache.schema.ts | packages/core/src/domain/model/provider/model-suggestion-cache.schema.ts | model | zod schema |
| packages/core/src/domain/provider/model/model-suggestion-cache.ts | packages/core/src/domain/model/provider/model-suggestion-cache.ts | model | 类型 |
| packages/core/src/domain/provider/model/model-suggestion.ts | packages/core/src/domain/model/provider/model-suggestion.ts | model | 类型 |
| packages/core/src/domain/provider/model/model-thinking-params.schema.ts | packages/core/src/domain/model/provider/model-thinking-params.schema.ts | model | zod schema |
| packages/core/src/domain/provider/model/model-thinking-params.ts | packages/core/src/domain/model/provider/model-thinking-params.ts | model | 类型 |
| packages/core/src/domain/provider/model/protocol-sampling-defaults.ts | packages/core/src/domain/model/provider/protocol-sampling-defaults.ts | model | 采样默认常量表 |
| packages/core/src/domain/provider/model/provider.ts | packages/core/src/domain/model/provider/provider.ts | model | 类型 |
| packages/core/src/domain/provider/model/saved-model-preprocess.ts | packages/core/src/domain/model/provider/saved-model-preprocess.ts | model | 预处理类型件 |
| packages/core/src/domain/provider/model/saved-model-settings-from-json.ts | packages/core/src/domain/model/provider/saved-model-settings-from-json.ts | model | JSON 还原纯件 |
| packages/core/src/domain/provider/model/saved-model-settings.schema.ts | packages/core/src/domain/model/provider/saved-model-settings.schema.ts | model | zod schema；TokenizerCounterModePref 引用改引下沉的 model/tokenizer（变更点 2） |
| packages/core/src/domain/provider/model/saved-model-settings.ts | packages/core/src/domain/model/provider/saved-model-settings.ts | model | 类型 |
| packages/core/src/domain/provider/model/saved-model.ts | packages/core/src/domain/model/provider/saved-model.ts | model | 类型；displayName 引用改引下沉的 model/provider（变更点 2） |
| packages/core/src/domain/provider/model/thinking-level-options.ts | packages/core/src/domain/model/provider/thinking-level-options.ts | model | 选项常量表 |
| packages/core/src/domain/provider/model/token-counter-mode-options.ts | packages/core/src/domain/model/provider/token-counter-mode-options.ts | model | 选项常量表；TokenizerOverride 类型改引下沉的 model/tokenizer（变更点 2） |
| packages/core/src/domain/provider/repositories/impl/kkv-model-suggestion.repository.ts | packages/core/src/domain/repo/provider/kkv-model-suggestion.repository.ts | repo | KKV 建议表封装 |
| packages/core/src/domain/provider/repositories/impl/sqlite-provider.repository.ts | packages/core/src/domain/repo/provider/sqlite-provider.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/provider/repositories/impl/sqlite-saved-model.repository.ts | packages/core/src/domain/repo/provider/sqlite-saved-model.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/provider/repositories/model-suggestion.port.ts | packages/core/src/domain/repo/provider/model-suggestion.port.ts | repo | 仓储端口与实现同居 |
| packages/core/src/domain/provider/repositories/provider.port.ts | packages/core/src/domain/repo/provider/provider.port.ts | repo | 同上（count-prompt-llm-input 的 Pick 引用随之归 repo/provider，R2-01） |
| packages/core/src/domain/provider/repositories/saved-model.port.ts | packages/core/src/domain/repo/provider/saved-model.port.ts | repo | 同上 |

### session-kkv（5）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/session-kkv/logic/file-cache-blob-codec.ts | packages/core/src/domain/component/session-kkv/file-cache-blob-codec.ts | component | spec 95 行点名：引 common 的 zlib-codec 与 rule-snapshot-codec 公共主题合法 |
| packages/core/src/domain/session-kkv/model/session-kkv-domains.ts | packages/core/src/domain/model/session-kkv/session-kkv-domains.ts | model | 域常量；WorkplaceDisplayStatus re-export 改指 model/workplace（变更点 2） |
| packages/core/src/domain/session-kkv/model/session-kkv-entry.ts | packages/core/src/domain/model/session-kkv/session-kkv-entry.ts | model | 类型 |
| packages/core/src/domain/session-kkv/repositories/impl/sqlite-session-kkv.repository.ts | packages/core/src/domain/repo/session-kkv/sqlite-session-kkv.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/session-kkv/repositories/session-kkv.port.ts | packages/core/src/domain/repo/session-kkv/session-kkv.port.ts | repo | 仓储端口同居；SessionKkvService 对外契约类型下沉 model/session-kkv（R1-13） |

### session-run-state（3）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/session-run-state/model/session-run-state.ts | packages/core/src/domain/model/session-run-state/session-run-state.ts | model | 类型 |
| packages/core/src/domain/session-run-state/repositories/impl/sqlite-session-run-state.repository.ts | packages/core/src/domain/repo/session-run-state/sqlite-session-run-state.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/session-run-state/repositories/session-run-state.port.ts | packages/core/src/domain/repo/session-run-state/session-run-state.port.ts | repo | 仓储端口同居 |

### settings（1）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/settings/i18n/keys.ts | packages/core/src/domain/component/settings/i18n/keys.ts | component | key 契约；spec 变更点 1 表点名 i18n/keys → component |

### skills（10）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/skills/logic/build-new-skill-doc.ts | packages/core/src/domain/component/skills/build-new-skill-doc.ts | component | 零 import 纯件 |
| packages/core/src/domain/skills/logic/effective-skills.ts | packages/core/src/domain/component/effective-skills/effective-skills.ts | component | spec 共用纯件清单点名独立主题（被 tool/chat 引） |
| packages/core/src/domain/skills/logic/parse-skill-front-matter.ts | packages/core/src/domain/component/skills/parse-skill-front-matter.ts | component | front-matter 解析纯件 |
| packages/core/src/domain/skills/logic/preview-skill-zip.ts | packages/core/src/domain/component/skills/preview-skill-zip.ts | component | zip 预览纯解析（引 component/zip 公共主题合法） |
| packages/core/src/domain/skills/logic/skill-paths.ts | packages/core/src/domain/component/skills/skill-paths.ts | component | 共用路径件（spec 共用清单 skills 主题，被 manager/tool 与 service/skills 引） |
| packages/core/src/domain/skills/logic/with-skill-front-matter-values.ts | packages/core/src/domain/component/skills/with-skill-front-matter-values.ts | component | 纯件 |
| packages/core/src/domain/skills/model/skill-name.ts | packages/core/src/domain/model/skills/skill-name.ts | model | 名字常量/类型 |
| packages/core/src/domain/skills/model/skill.schema.ts | packages/core/src/domain/model/skills/skill.schema.ts | model | zod schema（跨功能被 agent schema 引） |
| packages/core/src/domain/skills/repositories/impl/sqlite-skill-disabled-rule.repository.ts | packages/core/src/domain/repo/skills/sqlite-skill-disabled-rule.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/skills/repositories/skill-disabled-rule.port.ts | packages/core/src/domain/repo/skills/skill-disabled-rule.port.ts | repo | 仓储端口同居 |

### smart-sort-rule（9）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/smart-sort-rule/logic/compile-smart-sort-rule.ts | packages/core/src/domain/component/smart-sort-rule/compile-smart-sort-rule.ts | component | 规则编译纯件；CompiledSmartSortRule 改引下沉的 model/workplace 类型 |
| packages/core/src/domain/smart-sort-rule/logic/match-smart-sort-pattern.ts | packages/core/src/domain/component/smart-sort-rule/match-smart-sort-pattern.ts | component | 模式匹配纯件；对 component/workplace 的 SmartSort 值级引用见 gaps G-3 |
| packages/core/src/domain/smart-sort-rule/logic/parse-pattern-input.ts | packages/core/src/domain/component/smart-sort-rule/parse-pattern-input.ts | component | 入参解析纯件 |
| packages/core/src/domain/smart-sort-rule/logic/split-smart-sort-highlight-segments.ts | packages/core/src/domain/component/smart-sort-rule/split-smart-sort-highlight-segments.ts | component | 高亮拆分纯件，零 import |
| packages/core/src/domain/smart-sort-rule/model/smart-sort-rule-io.ts | packages/core/src/domain/model/smart-sort-rule/smart-sort-rule-io.ts | model | IO 形状类型 |
| packages/core/src/domain/smart-sort-rule/model/smart-sort-rule.schema.ts | packages/core/src/domain/model/smart-sort-rule/smart-sort-rule.schema.ts | model | zod schema |
| packages/core/src/domain/smart-sort-rule/model/smart-sort-rule.ts | packages/core/src/domain/model/smart-sort-rule/smart-sort-rule.ts | model | 类型 |
| packages/core/src/domain/smart-sort-rule/repositories/impl/sqlite-smart-sort-rule.repository.ts | packages/core/src/domain/repo/smart-sort-rule/sqlite-smart-sort-rule.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/smart-sort-rule/repositories/smart-sort-rule.port.ts | packages/core/src/domain/repo/smart-sort-rule/smart-sort-rule.port.ts | repo | 仓储端口同居 |

### tool（26）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/tool/builtin/builtin-tool-context.ts | packages/core/src/domain/manager/tool/builtin-tool-context.ts | manager | 工具上下文契约聚合：成员引各功能 service 契约，随变更点 3 改引各 manager 契约（R3） |
| packages/core/src/domain/tool/builtin/curl-tool.ts | packages/core/src/domain/component/tool/curl-tool.ts → 拆（HTTP 执行段 → packages/core/src/domain/repo/tool） | component | spec 变更点 1 拍板：入参校验段归 component、HTTP 执行段归 repo/tool |
| packages/core/src/domain/tool/builtin/overflow-sink.ts | packages/core/src/domain/repo/tool/overflow-sink.ts | repo | spec 变更点 1 repo 行点名：超长输出落 workspace 的写封装 |
| packages/core/src/domain/tool/builtin/register-builtin-tools.ts | packages/core/src/domain/manager/tool/register-builtin-tools.ts | manager | 工具装配编排（引 manager/mcp 适配，R3 登记） |
| packages/core/src/domain/tool/builtin/skill-tool.ts | packages/core/src/domain/manager/tool/skill-tool.ts → 拆（SKILL_TOOL_NAME 常量 → packages/core/src/domain/model/tool） | manager | spec 点名 builtin 工具进 manager；工具名常量随 vfs-tools 拆分归 model/tool |
| packages/core/src/domain/tool/builtin/subagent-tool.ts | packages/core/src/domain/manager/tool/subagent-tool.ts | manager | spec 点名 builtin 工具进 manager（引 component/chat scanner 走 R1） |
| packages/core/src/domain/tool/builtin/vfs-tools.ts | packages/core/src/domain/manager/tool/vfs-tools.ts → 拆（工具名常量 → packages/core/src/domain/model/tool） | manager | spec 变更点 1 拍板：工具名常量（FILE_TOOL_NAMES 等）归 model/tool，实现归 manager/tool |
| packages/core/src/domain/tool/builtin/search/curl-import.ts | packages/core/src/domain/component/tool/search/curl-import.ts | component | curl 命令解析 + 密钥检测纯件 |
| packages/core/src/domain/tool/builtin/search/preset-templates.ts | packages/core/src/domain/component/tool/search/preset-templates.ts | component | 出厂模板常量（随 types 同居，避免 model→component 反向） |
| packages/core/src/domain/tool/builtin/search/search-config.ts | packages/core/src/domain/manager/tool/search/search-config.ts | manager | 配置读取编排；KkvService/SecretStore type-only 改引 model 契约（变更点 3 同款） |
| packages/core/src/domain/tool/builtin/search/search-tool.ts | packages/core/src/domain/manager/tool/search/search-tool.ts | manager | builtin 工具实现 |
| packages/core/src/domain/tool/builtin/search/types.ts | packages/core/src/domain/component/tool/search/types.ts | component | search 内部接口契约 + 纯函数混合体（值级引 curl-import，无法上 model） |
| packages/core/src/domain/tool/builtin/search/engines/dispatch.ts | packages/core/src/domain/repo/tool/search/engines/dispatch.ts | repo | spec 变更点 1 repo 行点名 engines 为 fetch 封装 |
| packages/core/src/domain/tool/builtin/search/engines/duckduckgo.ts | packages/core/src/domain/repo/tool/search/engines/duckduckgo.ts | repo | 同上 |
| packages/core/src/domain/tool/builtin/search/engines/template-engine.ts | packages/core/src/domain/repo/tool/search/engines/template-engine.ts | repo | 同上 |
| packages/core/src/domain/tool/logic/build-tool-result-block.ts | packages/core/src/domain/manager/tool/build-tool-result-block.ts | manager | 引 component/chat 的 SkillToolRefResolver 跨主题 + tool-runner 类型，component 落点撞 R2 |
| packages/core/src/domain/tool/logic/format-tool-output.ts | packages/core/src/domain/manager/tool/format-tool-output.ts | manager | 引 component/vfs 的错误格式化跨主题，component 落点撞 R2 |
| packages/core/src/domain/tool/logic/fs-command.ts | packages/core/src/domain/component/command/fs-command.ts → 拆（dispatch 与 execute 段 → packages/core/src/domain/manager/tool） | component | spec 变更点 1/R1-01 三段拆：parse/classify/isMutating 纯段进共用主题 command |
| packages/core/src/domain/tool/logic/skill-read-truncation.ts | packages/core/src/domain/component/tool/skill-read-truncation.ts | component | 截断纯件（引同主题 limits） |
| packages/core/src/domain/tool/logic/tool-output-limits.ts | packages/core/src/domain/component/tool/tool-output-limits.ts | component | 零 import 常量与截断 |
| packages/core/src/domain/tool/logic/tool-path-policy.ts | packages/core/src/domain/component/tool/tool-path-policy.ts | component | 零 import 路径策略 |
| packages/core/src/domain/tool/logic/tool-registry.ts | packages/core/src/domain/component/tool/tool-registry.ts | component | 泛型内存注册表容器，零业务规则零 IO |
| packages/core/src/domain/tool/logic/tool-runner.ts | packages/core/src/domain/manager/tool/tool-runner.ts | manager | spec 变更点 1 点名 runner 编排 |
| packages/core/src/domain/tool/logic/tool-use-mutates-workspace.ts | packages/core/src/domain/component/tool/tool-use-mutates-workspace.ts | component | 突变判定纯件；isMutatingName 改引 component/command（公共主题放行） |
| packages/core/src/domain/tool/logic/vfs-tool-file-path.ts | packages/core/src/domain/component/tool/vfs-tool-file-path.ts | component | 路径解析纯件；FILE_OPEN_TOOL_NAMES 改引 model/tool 常量 |
| packages/core/src/domain/tool/model/tool.ts | packages/core/src/domain/model/tool/tool.ts | model | Tool/ExternalTool/RegisteredTool 契约（含下沉同居的工具名常量） |

### usage（4）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/usage/logic/build-usage-record.ts | packages/core/src/domain/component/usage/build-usage-record.ts | component | 记录构造纯件（仅引 model 类型） |
| packages/core/src/domain/usage/model/usage-record.ts | packages/core/src/domain/model/usage/usage-record.ts | model | 类型 |
| packages/core/src/domain/usage/repositories/impl/sqlite-usage-record.repository.ts | packages/core/src/domain/repo/usage/sqlite-usage-record.repository.ts | repo | 底表读写封装（usage_record mapper 的消费方，变更点 5） |
| packages/core/src/domain/usage/repositories/usage-record.port.ts | packages/core/src/domain/repo/usage/usage-record.port.ts | repo | 仓储端口同居 |

### vfs（54）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/vfs/content-store/impl/sqlite-vfs-content-store.ts | packages/core/src/domain/repo/vfs/sqlite-vfs-content-store.ts | repo | spec 变更点 1 repo 行点名 content-store 整体归 repo |
| packages/core/src/domain/vfs/content-store/vfs-content-store.port.ts | packages/core/src/domain/repo/vfs/vfs-content-store.port.ts | repo | content-store 端口与实现同居 |
| packages/core/src/domain/vfs/content-store/logic/blob-bytes-codec.ts | packages/core/src/domain/repo/vfs/blob-bytes-codec.ts | repo | 存量 encoding 常量，content-store 读侧兜底同居 |
| packages/core/src/domain/vfs/content-store/logic/resolve-stored-content.ts | packages/core/src/domain/repo/vfs/resolve-stored-content.ts | repo | content_store 读路径解出，与端口同居 |
| packages/core/src/domain/vfs/content-store/logic/zlib-accelerator.ts | packages/core/src/domain/component/common/zlib-accelerator.ts | component | spec 共用清单点名：三方共用、零静态 node: import |
| packages/core/src/domain/vfs/content-store/logic/zlib-codec.ts | packages/core/src/domain/component/common/zlib-codec.ts | component | 同上 |
| packages/core/src/domain/vfs/logic/action-xml-to-tool-uses.ts | packages/core/src/domain/component/vfs/action-xml-to-tool-uses.ts | component | XML→tool_use 纯转换 |
| packages/core/src/domain/vfs/logic/agent-allowed-paths.ts | packages/core/src/domain/component/vfs/agent-allowed-paths.ts | component | 零 import 纯件 |
| packages/core/src/domain/vfs/logic/compute-replace-not-found-error.ts | packages/core/src/domain/component/vfs/compute-replace-not-found-error.ts | component | 纯错误构造，零 import |
| packages/core/src/domain/vfs/logic/compute-replace-result.ts | packages/core/src/domain/component/vfs/compute-replace-result.ts | component | 替换结果计算纯件 |
| packages/core/src/domain/vfs/logic/ensure-parent-dirs.ts | packages/core/src/domain/manager/vfs/ensure-parent-dirs.ts | manager | 对 entry repo 的幂等建目录编排 |
| packages/core/src/domain/vfs/logic/extract-mutating-paths.ts | packages/core/src/domain/manager/tool/extract-mutating-paths.ts | manager | spec 拍板：消费 fs-command dispatch，随之归 manager/tool（跨功能挪动） |
| packages/core/src/domain/vfs/logic/file-history.ts | packages/core/src/domain/manager/vfs/file-history.ts | manager | spec 变更点 1 点名；自建 repo + 事务编排 |
| packages/core/src/domain/vfs/logic/format-vfs-error-for-llm.ts | packages/core/src/domain/component/vfs/format-vfs-error-for-llm.ts | component | 错误格式化纯件 |
| packages/core/src/domain/vfs/logic/format-vfs-error-for-user.ts | packages/core/src/domain/component/vfs/format-vfs-error-for-user.ts | component | 用户侧错误格式化纯件 |
| packages/core/src/domain/vfs/logic/longest-common-substring.ts | packages/core/src/domain/component/vfs/longest-common-substring.ts | component | 零 import 算法纯件 |
| packages/core/src/domain/vfs/logic/normalize-for-match.ts | packages/core/src/domain/component/vfs/normalize-for-match.ts | component | 归一化纯件 |
| packages/core/src/domain/vfs/logic/parent-dir.ts | packages/core/src/domain/component/vfs/parent-dir.ts | component | 纯路径函数（跨功能被引，候选共用件见 gaps G-4） |
| packages/core/src/domain/vfs/logic/read-user-vfs-save-baseline.ts | packages/core/src/domain/manager/vfs/read-user-vfs-save-baseline.ts | manager | 保存基线读取编排（VfsService 注入） |
| packages/core/src/domain/vfs/logic/restore-mutating-path-heads.ts | packages/core/src/domain/manager/vfs/restore-mutating-path-heads.ts | manager | head 恢复编排 |
| packages/core/src/domain/vfs/logic/revision-pair-key.ts | packages/core/src/domain/component/vfs/revision-pair-key.ts | component | 键构造纯件 |
| packages/core/src/domain/vfs/logic/seed-live-head-revisions.ts | packages/core/src/domain/manager/vfs/seed-live-head-revisions.ts | manager | 播种编排（content-store + entry + revision 三端口） |
| packages/core/src/domain/vfs/logic/user-vfs-action-xml.ts | packages/core/src/domain/component/vfs/user-vfs-action-xml.ts | component | XML 编解码纯件 |
| packages/core/src/domain/vfs/logic/user-vfs-save-mapping.ts | packages/core/src/domain/component/vfs/user-vfs-save-mapping.ts | component | diff 映射纯计算 |
| packages/core/src/domain/vfs/logic/validate-entry-name.ts | packages/core/src/domain/component/vfs/validate-entry-name.ts | component | 名字校验纯件 |
| packages/core/src/domain/vfs/logic/vfs-batch-path.ts | packages/core/src/domain/component/vfs/vfs-batch-path.ts | component | 零 import 路径纯件 |
| packages/core/src/domain/vfs/logic/vfs-copy.ts | packages/core/src/domain/component/vfs/vfs-copy.ts | component | spec 功能环表点名 component/vfs（manager/tool 引它走 R1） |
| packages/core/src/domain/vfs/logic/vfs-entry-ops.ts | packages/core/src/domain/component/vfs/vfs-entry-ops.ts | component | create/delete 组合纯件（单服务注入） |
| packages/core/src/domain/vfs/logic/vfs-exclude-prefixes.ts | packages/core/src/domain/component/vfs/vfs-exclude-prefixes.ts | component | 排除前缀判定纯件 |
| packages/core/src/domain/vfs/logic/vfs-grep.ts | packages/core/src/domain/component/vfs/vfs-grep.ts | component | 变更点 2 拍板函数留 component；VfsGrepOptions 类型下沉 model/vfs |
| packages/core/src/domain/vfs/logic/vfs-import-chunk.ts | packages/core/src/domain/component/vfs/vfs-import-chunk.ts | component | 分块纯计算，零 import |
| packages/core/src/domain/vfs/logic/vfs-move.ts | packages/core/src/domain/component/vfs/vfs-move.ts | component | spec 功能环表点名 component/vfs |
| packages/core/src/domain/vfs/logic/vfs-tree-copy.ts | packages/core/src/domain/manager/vfs/vfs-tree-copy.ts | manager | 协调 content-store + entry + revision 三端口的树复制编排 |
| packages/core/src/domain/vfs/logic/vfs-zip-archive.ts | packages/core/src/domain/component/zip/vfs-zip-archive.ts | component | spec 共用清单 zip 主题（VFS 的 zip 解析件） |
| packages/core/src/domain/vfs/logic/vfs-zip-build.ts | packages/core/src/domain/component/zip/vfs-zip-build.ts | component | 同上（fflate 纯调用） |
| packages/core/src/domain/vfs/logic/vfs-zip-central-dir.ts | packages/core/src/domain/component/zip/vfs-zip-central-dir.ts | component | 同上 |
| packages/core/src/domain/vfs/logic/vfs-zip-filename-decode.ts | packages/core/src/domain/component/zip/vfs-zip-filename-decode.ts | component | 同上 |
| packages/core/src/domain/vfs/logic/vfs-zip-limits.ts | packages/core/src/domain/component/zip/vfs-zip-limits.ts | component | 同上 |
| packages/core/src/domain/vfs/logic/vfs-zip-parse.ts | packages/core/src/domain/component/zip/vfs-zip-parse.ts | component | 同上（被 chat/skills 引） |
| packages/core/src/domain/vfs/logic/vfs-zip-path.ts | packages/core/src/domain/component/zip/vfs-zip-path.ts | component | 同上 |
| packages/core/src/domain/vfs/logic/vfs-zip-validate.ts | packages/core/src/domain/component/zip/vfs-zip-validate.ts | component | 同上 |
| packages/core/src/domain/vfs/logic/write-with-revision.ts | packages/core/src/domain/manager/vfs/write-with-revision.ts | manager | 统一写入口（父目录 + 校验 + 版本行）编排 |
| packages/core/src/domain/vfs/model/vfs-content-size.ts | packages/core/src/domain/model/vfs/vfs-content-size.ts | model | 类型 |
| packages/core/src/domain/vfs/model/vfs-entry.ts | packages/core/src/domain/model/vfs/vfs-entry.ts | model | 类型 |
| packages/core/src/domain/vfs/model/vfs-list-entry.ts | packages/core/src/domain/model/vfs/vfs-list-entry.ts | model | 类型 |
| packages/core/src/domain/vfs/model/vfs-options.ts | packages/core/src/domain/model/vfs/vfs-options.ts | model | 类型/常量 |
| packages/core/src/domain/vfs/model/vfs-revision.ts | packages/core/src/domain/model/vfs/vfs-revision.ts | model | 类型 |
| packages/core/src/domain/vfs/ports/vfs-io.port.ts | packages/core/src/domain/model/vfs/vfs-io.port.ts | model | 非仓储端口契约归 model |
| packages/core/src/domain/vfs/ports/vfs-restore.port.ts | packages/core/src/domain/model/vfs/vfs-restore.port.ts | model | 同上 |
| packages/core/src/domain/vfs/ports/vfs-service.port.ts | packages/core/src/domain/model/vfs/vfs-service.port.ts | model | 同上；VfsGrepOptions 类型下沉同层（变更点 2） |
| packages/core/src/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.ts | packages/core/src/domain/repo/vfs/sqlite-vfs-entry.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.ts | packages/core/src/domain/repo/vfs/sqlite-vfs-revision.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/vfs/repositories/vfs-entry.port.ts | packages/core/src/domain/repo/vfs/vfs-entry.port.ts | repo | 仓储端口与实现同居 |
| packages/core/src/domain/vfs/repositories/vfs-revision.port.ts | packages/core/src/domain/repo/vfs/vfs-revision.port.ts | repo | 同上 |

### workplace（17）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/domain/workplace/logic/default-dir-rule.ts | packages/core/src/domain/model/workplace/default-dir-rule.ts | model | 默认目录规则常量（判据「常量 → model」） |
| packages/core/src/domain/workplace/logic/diff-workplace-paths.ts | packages/core/src/domain/component/workplace/diff-workplace-paths.ts | component | diff 纯计算（引 rule-snapshot-codec 公共主题合法） |
| packages/core/src/domain/workplace/logic/front-matter.ts | packages/core/src/domain/component/workplace/front-matter.ts | component | front-matter 纯解析，零 import |
| packages/core/src/domain/workplace/logic/load-or-fill-file-cache.ts | packages/core/src/domain/manager/workplace/load-or-fill-file-cache.ts | manager | file_cache 命中/回填 + OOM 闸门 + 后台写调度，缓存业务规则 |
| packages/core/src/domain/workplace/logic/rule-snapshot-codec.ts | packages/core/src/domain/component/rule-snapshot-codec/rule-snapshot-codec.ts | component | spec 共用清单点名独立主题；WorkplaceDisplayStatus 类型拆下沉 model/workplace（变更点 2） |
| packages/core/src/domain/workplace/logic/smart-sort.ts | packages/core/src/domain/component/workplace/smart-sort.ts | component | 变更点 2 拍板 smart-sort 函数留 component/workplace；CompiledSmartSortRule 类型声明拆下沉 model/workplace |
| packages/core/src/domain/workplace/logic/workplace-display.ts | packages/core/src/domain/component/workplace/workplace-display.ts | component | 显示派生纯件 |
| packages/core/src/domain/workplace/logic/workplace-eval.ts | packages/core/src/domain/component/workplace/workplace-eval.ts | component | 排序/过滤评估纯件 |
| packages/core/src/domain/workplace/logic/workplace-file-tree.ts | packages/core/src/domain/component/workplace/workplace-file-tree.ts | component | 文件树构建纯件 |
| packages/core/src/domain/workplace/logic/workplace-labels.ts | packages/core/src/domain/component/workplace/workplace-labels.ts | component | 标签表纯件 |
| packages/core/src/domain/workplace/logic/workplace-materialize-engine.ts | packages/core/src/domain/manager/workplace/workplace-materialize-engine.ts | manager | 对 entry repo 的物化写入编排 |
| packages/core/src/domain/workplace/logic/workplace-rule-engine.ts | packages/core/src/domain/manager/workplace/workplace-rule-engine.ts | manager | 规则应用编排（引 component/vfs 的 ParentDir 走 R1） |
| packages/core/src/domain/workplace/logic/workplace-tree.ts | packages/core/src/domain/component/workplace/workplace-tree.ts | component | 路径树纯构建（引 component/vfs 的 ParentDir，见 gaps G-4） |
| packages/core/src/domain/workplace/model/workplace-rule-view.ts | packages/core/src/domain/model/workplace/workplace-rule-view.ts | model | 类型；CompiledSmartSortRule 引用改指本层下沉类型（变更点 2） |
| packages/core/src/domain/workplace/model/workplace-types.ts | packages/core/src/domain/model/workplace/workplace-types.ts | model | 类型（含下沉同居的 WorkplaceDisplayStatus） |
| packages/core/src/domain/workplace/repositories/impl/sqlite-workplace.repository.ts | packages/core/src/domain/repo/workplace/sqlite-workplace.repository.ts | repo | 底表读写封装 |
| packages/core/src/domain/workplace/repositories/workplace.port.ts | packages/core/src/domain/repo/workplace/workplace.port.ts | repo | 仓储端口同居 |

---

## 表 b：infra 迁走文件（变更点 5）

### tokenizer（实测 28 文件：迁 23、留 4、删 1）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/infra/tokenizer/index.ts | packages/core/src/public/tokenizer.ts | public | 变更点 6 拍板：入口迁 public，导出符号面不变，PromptBuilder.cliText 类属性显式转发 |
| packages/core/src/infra/tokenizer/ports/token-counter.port.ts | packages/core/src/domain/model/tokenizer/token-counter.port.ts | model | R1-11 拍板整体迁（countMessages 保留、ChatMessageData 依赖走 R6，断言零删除） |
| packages/core/src/infra/tokenizer/ports/token-counter-registry.port.ts | packages/core/src/domain/model/tokenizer/token-counter-registry.port.ts | model | 同上（成员仅 TokenCounter/TokenizerOverride，无 repo 引用） |
| packages/core/src/infra/tokenizer/impl/heuristic-token-counter.ts | packages/core/src/domain/manager/tokenizer/heuristic-token-counter.ts | manager | spec 点名 HeuristicTokenCounter 认识消息模型 |
| packages/core/src/infra/tokenizer/logic/chat-token-estimate-memo.ts | packages/core/src/domain/manager/tokenizer/chat-token-estimate-memo.ts | manager | spec 点名（缓存编排） |
| packages/core/src/infra/tokenizer/logic/count-openai-style-message.ts | packages/core/src/domain/component/tokenizer/count-openai-style-message.ts | component | 消息计数公式纯件 |
| packages/core/src/infra/tokenizer/logic/count-prompt-llm-input.ts | packages/core/src/domain/manager/tokenizer/count-prompt-llm-input.ts | manager | 契约含 SavedModelRepository Pick（repo 端口），R2-01 拍板契约与实现同居 manager |
| packages/core/src/infra/tokenizer/logic/count-tokens.ts | packages/core/src/domain/component/tokenizer/count-tokens.ts | component | 计数公式纯件 |
| packages/core/src/infra/tokenizer/logic/create-default-registry.ts | packages/core/src/domain/manager/tokenizer/create-default-registry.ts | manager | DefaultTokenCounterRegistry 实例 |
| packages/core/src/infra/tokenizer/logic/estimate-tokens-cjk-aware.ts | packages/core/src/domain/component/tokenizer/estimate-tokens-cjk-aware.ts | component | CJK 估算纯件 |
| packages/core/src/infra/tokenizer/logic/pick-last-prompt-usage.ts | packages/core/src/domain/manager/tokenizer/pick-last-prompt-usage.ts | manager | LastPromptUsage（spec manager 行点名） |
| packages/core/src/infra/tokenizer/logic/prompt-whole-cache.ts | packages/core/src/domain/repo/tokenizer/prompt-whole-cache.ts | repo | spec 点名：KKV 域读写 + 缓存编排 |
| packages/core/src/infra/tokenizer/logic/read-token-counter-mode-pref.ts | packages/core/src/domain/model/tokenizer/read-token-counter-mode-pref.ts | model | 变更点 2 拍板 TokenCounterModePref（纯枚举 parse）下沉 |
| packages/core/src/infra/tokenizer/logic/context-window-map.ts | packages/core/src/domain/component/tokenizer/context-window-map.ts | component | 上下文窗口规则表 |
| packages/core/src/infra/tokenizer/logic/resolve-context-window.ts | packages/core/src/domain/component/tokenizer/resolve-context-window.ts | component | 规则表查询纯件 |
| packages/core/src/infra/tokenizer/logic/seed-context-window-tokens.ts | packages/core/src/domain/component/tokenizer/seed-context-window-tokens.ts | component | seed 纯件（default-saved-model-settings 上移 manager 后 R1 引用合法） |
| packages/core/src/infra/tokenizer/logic/resolve-current-prompt-tokens.ts | packages/core/src/domain/manager/tokenizer/resolve-current-prompt-tokens.ts | manager | CurrentPromptTokens；session-kkv port 的 type-only 改引 model/session-kkv（R1-13） |
| packages/core/src/infra/tokenizer/logic/resolve-prompt-tokens-with-backfill.ts | packages/core/src/domain/manager/tokenizer/resolve-prompt-tokens-with-backfill.ts | manager | PromptTokens（消费方全在 manager 层） |
| packages/core/src/infra/tokenizer/logic/resolve-tokenizer-family.ts | packages/core/src/domain/component/tokenizer/resolve-tokenizer-family.ts → 拆（TokenizerOverride 类型 → packages/core/src/domain/model/tokenizer） | component | spec 点名家族解析归 component；变更点 2 拍板 TokenizerOverride 类型下沉 model |
| packages/core/src/infra/tokenizer/logic/serialize-tools-for-token-count.ts | packages/core/src/domain/component/tokenizer/serialize-tools-for-token-count.ts | component | 工具序列化纯件 |
| packages/core/src/infra/tokenizer/logic/session-api-prompt-token-cache.ts | packages/core/src/domain/repo/tokenizer/session-api-prompt-token-cache.ts | repo | spec 点名 KKV 域读写 + 缓存编排 |
| packages/core/src/infra/tokenizer/logic/session-api-prompt-token-store.ts | packages/core/src/domain/repo/tokenizer/session-api-prompt-token-store.ts | repo | 同上 |
| packages/core/src/infra/tokenizer/logic/token-chunk-cache.ts | packages/core/src/domain/repo/tokenizer/token-chunk-cache.ts | repo | 同上 |
| packages/core/src/infra/tokenizer/logic/serialize-prompt-input.ts | （删除，不迁移） | — | 整文件是对 service 的转发别名；入口 public/tokenizer.ts 显式转发 PromptBuilder.cliText 属性（变更点 5） |
| packages/core/src/infra/tokenizer/encoding-registry.ts | packages/core/src/infra/tokenizer/encoding-registry.ts（不动） | infra | spec 核实对 model 契约零引用，留 infra |
| packages/core/src/infra/tokenizer/logic/incremental-token-counter.ts | packages/core/src/infra/tokenizer/logic/incremental-token-counter.ts（不动） | infra | 同上（仅引 infra/log） |
| packages/core/src/infra/tokenizer/logic/chunk-splitter.ts | packages/core/src/infra/tokenizer/logic/chunk-splitter.ts（不动） | infra | 同上 |
| packages/core/src/infra/tokenizer/logic/count-text-with-tokenizer.ts | packages/core/src/infra/tokenizer/logic/count-text-with-tokenizer.ts（不动） | infra | TokenizerTextCount，spec 点名留 infra |

### nmtp（3 文件全部迁出；infra 只留泛型 create-driver-registry）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/infra/nmtp/index.ts | packages/core/src/public/nmtp.ts | public | 变更点 6/R1-05 拍板：入口迁 public，re-export 改指 manager/tokenizer 契约与 registry |
| packages/core/src/infra/nmtp/ports/tokenizer-driver.port.ts | packages/core/src/domain/manager/tokenizer/tokenizer-driver.port.ts | manager | R2-01 拍板：契约成员实引 model 类型与 repo 层端口（SavedModelRepository Pick），manager 是两类引用都合法的唯一落点 |
| packages/core/src/infra/nmtp/logic/registry.ts | packages/core/src/domain/manager/tokenizer/registry.ts | manager | TokenizerRegistry 实例化点，与契约同居（消费方全在 manager/tokenizer） |

### llm-protocol（实测 32 文件：迁 10、入口迁 public、留 21）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/infra/llm-protocol/index.ts | packages/core/src/public/llm-protocol.ts | public | 变更点 6 拍板：入口迁 public，同时 re-export 迁去 domain 的 adapter 契约与留 infra 的 SSE/注册表件 |
| packages/core/src/infra/llm-protocol/impl/anthropic.adapter.ts | packages/core/src/domain/repo/llm/anthropic.adapter.ts | repo | spec 点名：认识聊天消息与采样参数的外部调用封装 |
| packages/core/src/infra/llm-protocol/impl/gemini.adapter.ts | packages/core/src/domain/repo/llm/gemini.adapter.ts | repo | 同上 |
| packages/core/src/infra/llm-protocol/impl/openai.adapter.ts | packages/core/src/domain/repo/llm/openai.adapter.ts | repo | 同上 |
| packages/core/src/infra/llm-protocol/logic/anthropic-content-mapper.ts | packages/core/src/domain/repo/llm/anthropic-content-mapper.ts | repo | content mapper（认识消息内容块） |
| packages/core/src/infra/llm-protocol/logic/gemini-content-mapper.ts | packages/core/src/domain/repo/llm/gemini-content-mapper.ts | repo | 同上 |
| packages/core/src/infra/llm-protocol/logic/openai-content-mapper.ts | packages/core/src/domain/repo/llm/openai-content-mapper.ts | repo | 同上 |
| packages/core/src/infra/llm-protocol/logic/apply-thinking-to-body.ts | packages/core/src/domain/repo/llm/apply-thinking-to-body.ts | repo | spec 点名随 adapter 迁 |
| packages/core/src/infra/llm-protocol/logic/tool-definitions.ts | packages/core/src/domain/repo/llm/tool-definitions.ts | repo | spec 点名 ToolDefinitions 迁 repo/llm（public 入口 re-export 不断） |
| packages/core/src/infra/llm-protocol/logic/text-only-content.ts | packages/core/src/domain/repo/llm/text-only-content.ts | repo | adapter 的 text-only 提取，实引 chat model 类型 |
| packages/core/src/infra/llm-protocol/ports/adapter.port.ts | packages/core/src/domain/repo/llm/adapter.port.ts → 拆（类型 → packages/core/src/domain/model/llm） | repo | spec 点名：文件归 repo/llm，纯类型部分拆 model/llm |
| packages/core/src/infra/llm-protocol/logic/anthropic-api-version.ts | packages/core/src/infra/llm-protocol/logic/anthropic-api-version.ts（不动） | infra | 厂商传输头常量，纯协议细节 |
| packages/core/src/infra/llm-protocol/logic/anthropic-sse-parser.ts | packages/core/src/infra/llm-protocol/logic/anthropic-sse-parser.ts（不动） | infra | spec 点名：SSE/解析器留 infra |
| packages/core/src/infra/llm-protocol/logic/anthropic-tool-names.ts | packages/core/src/infra/llm-protocol/logic/anthropic-tool-names.ts（不动） | infra | 厂商工具名表，纯传输细节 |
| packages/core/src/infra/llm-protocol/logic/debug-fetch.ts | packages/core/src/infra/llm-protocol/logic/debug-fetch.ts（不动） | infra | 调试抓包 |
| packages/core/src/infra/llm-protocol/logic/dispatch-sse-chunk.ts | packages/core/src/infra/llm-protocol/logic/dispatch-sse-chunk.ts（不动） | infra | SSE 分发 |
| packages/core/src/infra/llm-protocol/logic/gemini-sse-parser.ts | packages/core/src/infra/llm-protocol/logic/gemini-sse-parser.ts（不动） | infra | SSE 解析器 |
| packages/core/src/infra/llm-protocol/logic/http-util.ts | packages/core/src/infra/llm-protocol/logic/http-util.ts（不动） | infra | HTTP 机制件 |
| packages/core/src/infra/llm-protocol/logic/inline-thinking-parser.ts | packages/core/src/infra/llm-protocol/logic/inline-thinking-parser.ts（不动） | infra | spec 点名解析器留 infra |
| packages/core/src/infra/llm-protocol/logic/llm-sse-transport.ts | packages/core/src/infra/llm-protocol/logic/llm-sse-transport.ts（不动） | infra | SSE 传输（KFP 不动条目） |
| packages/core/src/infra/llm-protocol/logic/openai-sse-parser.ts | packages/core/src/infra/llm-protocol/logic/openai-sse-parser.ts（不动） | infra | SSE 解析器 |
| packages/core/src/infra/llm-protocol/logic/registry.ts | packages/core/src/infra/llm-protocol/logic/registry.ts（不动） | infra | spec 点名注册表留 infra |
| packages/core/src/infra/llm-protocol/logic/request-abort.ts | packages/core/src/infra/llm-protocol/logic/request-abort.ts（本体留任；:31 对 AbortError 的转发删除） | infra | 变更点 5 拍板：转发删除，AbortError 改引 infra/abort；cloud-sync-coordinator 的引用随之解决 |
| packages/core/src/infra/llm-protocol/logic/sse-chunk-emitter.ts | packages/core/src/infra/llm-protocol/logic/sse-chunk-emitter.ts（不动） | infra | SSE 机制 |
| packages/core/src/infra/llm-protocol/logic/sse-data-line.ts | packages/core/src/infra/llm-protocol/logic/sse-data-line.ts（不动） | infra | SSE 机制 |
| packages/core/src/infra/llm-protocol/logic/sse-json-events.ts | packages/core/src/infra/llm-protocol/logic/sse-json-events.ts（不动） | infra | SSE 机制 |
| packages/core/src/infra/llm-protocol/logic/sse-line-buffer.ts | packages/core/src/infra/llm-protocol/logic/sse-line-buffer.ts（不动） | infra | SSE 机制 |
| packages/core/src/infra/llm-protocol/logic/sse-parse-errors.ts | packages/core/src/infra/llm-protocol/logic/sse-parse-errors.ts（不动） | infra | SSE 机制 |
| packages/core/src/infra/llm-protocol/logic/stream-partial-blocks.ts | packages/core/src/infra/llm-protocol/logic/stream-partial-blocks.ts（不动） | infra | 流式传输机制 |
| packages/core/src/infra/llm-protocol/logic/stream-watchdog.ts | packages/core/src/infra/llm-protocol/logic/stream-watchdog.ts（不动） | infra | spec 点名看门狗留 infra |
| packages/core/src/infra/llm-protocol/logic/tool-arguments-parse.ts | packages/core/src/infra/llm-protocol/logic/tool-arguments-parse.ts（不动） | infra | 参数字符串 JSON 解析纯机制件，零 domain 引用 |
| packages/core/src/infra/llm-protocol/logic/usage-parser.ts | packages/core/src/infra/llm-protocol/logic/usage-parser.ts（不动） | infra | 用量字段解析器 |

### mcp（8 文件：迁 3、留 5）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/infra/mcp/impl/mcp-config-store.ts | packages/core/src/domain/repo/mcp/mcp-config-store.ts | repo | spec 点名；去掉对 @/service/kkv 的引用，改引 model 的 KKV 读契约 |
| packages/core/src/infra/mcp/impl/mcp-oauth-provider.ts | packages/core/src/domain/repo/mcp/mcp-oauth-provider.ts | repo | spec 点名随配置存取迁 |
| packages/core/src/infra/mcp/impl/create-mcp-connection-manager.ts | packages/core/src/domain/manager/mcp/create-mcp-connection-manager.ts | manager | spec 点名：连接管理实现回到 domain（端口已在 model/mcp） |
| packages/core/src/infra/mcp/impl/http-mcp-transport.ts | packages/core/src/infra/mcp/impl/http-mcp-transport.ts（不动） | infra | spec 点名 HTTP/SSE 传输留 infra |
| packages/core/src/infra/mcp/impl/official-mcp-client.ts | packages/core/src/infra/mcp/impl/official-mcp-client.ts（不动） | infra | spec 点名官方客户端留 infra |
| packages/core/src/infra/mcp/logic/build-request-headers.ts | packages/core/src/infra/mcp/logic/build-request-headers.ts（不动） | infra | spec 点名请求头构造留 infra |
| packages/core/src/infra/mcp/logic/parse-sse-frames.ts | packages/core/src/infra/mcp/logic/parse-sse-frames.ts（不动） | infra | spec 点名帧解析留 infra |
| packages/core/src/infra/mcp/ports/mcp-transport.port.ts | packages/core/src/infra/mcp/ports/mcp-transport.port.ts（不动） | infra | 传输端口随传输机制留 infra |

### db-backup（5 文件：迁 3、留 2）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/infra/db-backup/provider-tables.ts | packages/core/src/domain/repo/provider/provider-tables.ts | repo | spec 点名：服务商三表快照/清洗定义 |
| packages/core/src/infra/db-backup/provider-table-snapshot.ts | packages/core/src/domain/repo/provider/provider-table-snapshot.ts | repo | spec 点名：快照 IO/校验 |
| packages/core/src/infra/db-backup/export-database-backup.ts | packages/core/src/domain/manager/provider/export-database-backup.ts | manager | spec 点名：备份编排归 manager |
| packages/core/src/infra/db-backup/sqlite-backup-header.ts | packages/core/src/infra/db-backup/sqlite-backup-header.ts（不动） | infra | spec 点名留 infra（core-shim 不动项之一） |
| packages/core/src/infra/db-backup/index.ts | packages/core/src/infra/db-backup/index.ts（留任，re-export 收窄至 sqlite-backup-header） | infra | 迁走件的转发按 R4 删除，消费方直引 repo/provider、manager/provider |

### db-maintenance（3 文件：迁 1、留 2）

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/infra/db-maintenance/impl/db-maintenance.service.ts | packages/core/src/domain/manager/maintenance/db-maintenance.service.ts | manager | spec 点名：「缓存 GC → WAL checkpoint → VACUUM」是维护编排 |
| packages/core/src/infra/db-maintenance/db-maintenance.port.ts | packages/core/src/infra/db-maintenance/db-maintenance.port.ts（不动） | infra | spec 点名 port 留 infra |
| packages/core/src/infra/db-maintenance/index.ts | packages/core/src/infra/db-maintenance/index.ts（留任，re-export 收窄至 port 类型） | infra | DbMaintenance 转发删除（R4），消费方直引 manager/maintenance |

---

## 表 c：service 搬进 manager 的文件（变更点 4）

每节末尾列该功能留在 service 的部分。

### chat

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/chat/impl/project.service.ts | packages/core/src/domain/manager/chat/project.service.ts | manager | 项目事务与复制链（变更点 4 清单） |
| packages/core/src/service/chat/impl/session.service.ts | packages/core/src/domain/manager/chat/session.service.ts | manager | 会话异步复制状态机与整树软删 |
| packages/core/src/service/chat/impl/message.service.ts | packages/core/src/domain/manager/chat/message.service.ts | manager | 消息与账本同事务 |
| packages/core/src/service/chat/impl/message-transcript-effects.service.ts | packages/core/src/domain/manager/chat/message-transcript-effects.service.ts | manager | hide/show 补偿编排 |
| packages/core/src/service/chat/impl/usage-stats.service.ts | packages/core/src/domain/repo/chat/usage-stats/（8 类统计 SQL）→ 拆（聚合规则 → packages/core/src/domain/manager/chat） | repo | Step 8：全 core 唯一绕过仓储直连 SQL 的服务，SQL 封装新建统计仓储，聚合编排进 manager |

留 service/chat：`chat-service-factory.ts`、message/project/session/message-transcript-effects/usage-stats/user-vfs-turn 六个 port、`impl/user-vfs-turn.service.ts`（改引 manager/tool，R1）。

### message-checkpoint

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/message-checkpoint/impl/message-checkpoint.service.ts | packages/core/src/domain/manager/message-checkpoint/message-checkpoint.service.ts | manager | capture 事务（变更点 4 清单） |
| packages/core/src/service/message-checkpoint/impl/message-rollback.service.ts | packages/core/src/domain/manager/message-checkpoint/message-rollback.service.ts | manager | 回滚状态机 |

留 service/message-checkpoint：`message-checkpoint-factory.ts`、`checkpoint-repo-wiring.ts`、message-checkpoint/message-rollback 两个 port。

### vfs

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/vfs/impl/vfs.service.ts | packages/core/src/domain/manager/vfs/vfs.service.ts | manager | spec 变更点 4 清单（VFS 编排本体） |
| packages/core/src/service/vfs/impl/revision-aware-vfs.service.ts | packages/core/src/domain/manager/vfs/revision-aware-vfs.service.ts | manager | 版本行契约 |
| packages/core/src/service/vfs/impl/vfs-zip-io.service.ts | packages/core/src/domain/manager/vfs/vfs-zip-io.service.ts | manager | 事务化导入导出 |
| packages/core/src/service/vfs/impl/vfs-batch-io.service.ts | packages/core/src/domain/manager/vfs/vfs-batch-io.service.ts | manager | 批量导入导出编排 |
| packages/core/src/service/vfs/impl/character-card-import.service.ts | packages/core/src/domain/manager/vfs/character-card-import.service.ts | manager | 事务化导入（变更点 4 将其列在 vfs 行） |
| packages/core/src/service/vfs/logic/ensure-import-dir-rules.ts | packages/core/src/domain/manager/vfs/ensure-import-dir-rules.ts | manager | 变更点 3 点名：VFS 业务编排 → manager/vfs，同时切断 agent/mcp/overflow-sink 的传递性污染 |

留 service/vfs：`vfs.port.ts`、`impl/vfs-io.service.ts`（门面，spec 点名）、`impl/filtering-vfs.service.ts`、`impl/import-failure.ts`、`logic/import-target-context.ts`、`logic/vfs-import-metrics.ts`、`build-user-vfs-turn-op.ts`、`glob-match.ts`（后六件变更点 4 未点名，按未列即留处理，见 gaps G-6）。

### workplace

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/workplace/impl/workplace.service.ts | packages/core/src/domain/manager/workplace/workplace.service.ts | manager | 规则 upsert（变更点 4 清单） |
| packages/core/src/service/workplace/assemble-workplace-display.ts | packages/core/src/domain/manager/workplace/assemble-workplace-display.ts | manager | 前缀拼装 |
| packages/core/src/service/workplace/refresh-rule-snapshot.ts | packages/core/src/domain/manager/workplace/refresh-rule-snapshot.ts | manager | 快照刷新 |

留 service/workplace：`create-workplace-service.ts`、`workplace.port.ts`（类型下沉 model/workplace 的部分见 gaps G-5）、`impl/workplace-view-cache.ts`。

### provider

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/provider/impl/provider.service.ts | packages/core/src/domain/manager/provider/provider.service.ts | manager | CRUD + 密钥补偿写（变更点 4 清单） |
| packages/core/src/service/provider/impl/provider-model.service.ts | packages/core/src/domain/manager/provider/provider-model.service.ts | manager | 模型 CRUD 编排 |
| packages/core/src/service/provider/impl/model-request.service.ts | packages/core/src/domain/manager/provider/model-request.service.ts | manager | 请求执行与重试矩阵 |
| packages/core/src/service/provider/impl/model-retry-policy.service.ts | packages/core/src/domain/manager/provider/model-retry-policy.service.ts | manager | 重试策略 |

留 service/provider：`provider-service-factory.ts`、五个 port、`logic/resolve-token-counter-mode-for-model.ts`（变更点 4 未点名，见 gaps G-6）。

### skills / smart-sort-rule / agent

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/skills/impl/skills.service.ts | packages/core/src/domain/manager/skills/skills.service.ts | manager | 两域技能 CRUD（变更点 4 清单） |
| packages/core/src/service/smart-sort-rule/impl/smart-sort-rule.service.ts | packages/core/src/domain/manager/smart-sort-rule/smart-sort-rule.service.ts | manager | CRUD/排序/预览/重置 |
| packages/core/src/service/agent/impl/agent-registry.service.ts | packages/core/src/domain/manager/agent/agent-registry.service.ts | manager | 两层合并、general 规则 |

留 service：skills 的 `create-skills-service.ts` 与 `skills.port.ts`；smart-sort-rule 的工厂与 port；agent 的 `impl/agent-runner.ts`、`logic/run-agent-turn.ts` 等运行编排（spec 点名留 service）、其余 port/工厂。

### prompt

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/prompt/render-prompt.ts | packages/core/src/domain/manager/prompt/render-prompt.ts | manager | 跨主题取件组装（引 component/chat、component/prompt、model/prompt），R1-04 拍板 manager 是唯一合法层 |
| packages/core/src/service/prompt/apply-thinking-context-for-llm.ts | packages/core/src/domain/manager/prompt/apply-thinking-context-for-llm.ts | manager | 思考上下文注入编排（同上） |
| packages/core/src/service/prompt/normalize-orphan-tool-results-for-llm.ts | packages/core/src/domain/manager/prompt/normalize-orphan-tool-results-for-llm.ts | manager | 孤儿工具结果归一编排（同上） |
| packages/core/src/service/prompt/prompt-preview-turns.ts | packages/core/src/domain/component/prompt/prompt-preview-turns.ts | component | 零 import 纯 JSON 格式化，无跨主题依赖（R1-04） |
| packages/core/src/service/prompt/resolve-preview-thinking-context.ts | packages/core/src/service/prompt/resolve-preview-thinking-context.ts（不动） | service | 变更点 4 拍板：入参是 service 偏好契约的 type-only 窄切片，上移收益为零 |

### template

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/template/impl/template-pull.service.ts | packages/core/src/domain/manager/template/template-pull.service.ts | manager | 事务内 VFS 替换 + 规则复制（变更点 4 清单） |
| packages/core/src/service/template/logic/initialize-session-workspace.ts | packages/core/src/domain/manager/template/initialize-session-workspace.ts | manager | 会话工作区初始化编排 |
| packages/core/src/service/template/logic/push-session-workspace.ts | packages/core/src/domain/manager/template/push-session-workspace.ts | manager | 推送编排 |

留 service/template：`create-template-pull-service.ts`、`template-pull.port.ts`。

### 其余

| 旧路径 | 新路径 | 归层 | 理由 |
|---|---|---|---|
| packages/core/src/service/compaction-conditions/impl/compaction-conditions-store.service.ts | packages/core/src/domain/manager/compaction-conditions/compaction-conditions-store.service.ts | manager | 存取挂点（变更点 4「其余」行） |
| packages/core/src/service/session-kkv/logic/clear-session-prompt-caches.ts | packages/core/src/domain/manager/session-kkv/clear-session-prompt-caches.ts | manager | 提示词缓存清理副作用挂点（同上） |
| packages/core/src/service/persistent-state/impl/persistent-state.service.ts | packages/core/src/domain/manager/persistent-state/persistent-state.service.ts | manager | 工作区指针 SSoT 存取（同上；spec 未指名 manager，按功能新建，见 gaps G-7） |

### 整体留在 service 的（spec 变更点 4 点名 + 未点名件）

- spec 点名：`agent-runner`、`run-agent-turn`、`user-vfs-turn.service`、`run-compaction.ts`、`vfs-io.service`（门面）、`resolve-preview-thinking-context.ts`、各 port 与工厂。
- 变更点 4 未点名、按「未列即留」处理：kkv（`kkv.service.ts`、工厂与 port）、session-fs、persistent-preferences（含 `preference-keys.ts`）、session-run-state 工厂与 port、`coordinated-write.ts`、`integrity-repair.ts`（`IntegrityRepairOperation` 类型下沉 model，见变更点 3）、agent 侧 `impl/chat-agent-session.ts`、`impl/ephemeral-overlay-agent-session.ts`、`logic/*` 六件、`default-subagent-definition.ts`、session-kkv 的 `index.ts`/`create-session-kkv-service.ts`、`service/vfs` 未点名件（见 gaps G-6）。

---

## gaps（底账撰写中发现、spec 未逐条点名的事项）

| 编号 | 事项 |
|---|---|
| G-1 | spec 93 行共用清单称 zip 主题有「9 个 zip 解析文件」，实测 `packages/core/src/domain/vfs/logic/` 下 `vfs-zip-*` 共 8 个，本底账 8 件全进 component/zip；第 9 件若指 `vfs-import-chunk.ts`（zip 导入分块、零 import），按纯分块计算归 component/vfs，实现时按实际消费面复核。 |
| G-2 | spec 93 行「字符预算、确定性切分、增量计数」三个 common 候选无法唯一对应文件：「确定性切分」「增量计数」最接近的 chunk-splitter / incremental-token-counter 已被变更点 5 拍板留 infra；「字符预算」候选 `packages/core/src/domain/chat/logic/attachment/attach-budget.ts` 自带 attach 业务词，本底账归 component/chat/attachment。实现时按消费面复核是否进 common。 |
| G-3 | `packages/core/src/domain/smart-sort-rule/logic/match-smart-sort-pattern.ts`（→ component/smart-sort-rule）值级引 `packages/core/src/domain/workplace/logic/smart-sort.ts` 的 SmartSort（→ component/workplace）：两个主题之间的值级跨引 spec 未点名，R2 会报。解法候选：SmartSort 收进共用主题、或 match/compile 随 SmartSort 同主题（spec 拍板 3 允许按实际合并调整）。CompiledSmartSortRule 的类型面已按变更点 2 下沉 model/workplace 解决。 |
| G-4 | `packages/core/src/domain/vfs/logic/parent-dir.ts` 被 vfs、message-checkpoint（ensure-directory-chain）、workplace（rule-engine、tree）三功能引，符合「被两个以上功能引用」的共用判据但不在 spec 共用清单。本底账暂归 component/vfs；`workplace-tree.ts`（component/workplace）对它是跨主题值级引用，R2 会报。实现时把 parent-dir 升共用主题或进 common（spec 拍板 3 允许调整）。 |
| G-5 | model 层 `prompt-render-context.ts` 与 `builtin-tool-context.ts` 等 type-only 引 `packages/core/src/service/workplace/workplace.port.ts` 的 WorkplaceService：manager 消费方按变更点 3 改引 manager/workplace 契约即可，但 model 层的 `prompt-render-context.ts` 引 manager 契约仍向上违规，需按 R1-13 的 SessionKkvService 先例把 WorkplaceService 契约类型下沉 model/workplace（表 a/表 c 相应行已注明改引）。 |
| G-6 | 变更点 4 清单未覆盖的 service 文件：`packages/core/src/service/vfs/impl/filtering-vfs.service.ts`、`impl/import-failure.ts`、`logic/import-target-context.ts`、`logic/vfs-import-metrics.ts`、`build-user-vfs-turn-op.ts`、`glob-match.ts`、`packages/core/src/service/provider/logic/resolve-token-counter-mode-for-model.ts`、`packages/core/src/service/kkv/impl/kkv.service.ts` 等。本底账按「未列即留 service」处理；若搬动 vfs 导入链时这些件只被搬走的服务消费，应随迁 manager/vfs 并同步补登记。 |
| G-7 | 变更点 4「其余」行的 `persistent-state.service` 未指明 manager 名。其实现是 KKV 上的工作区指针存取（DefaultPersistentState backed by internal KKV），本底账按功能新建 `packages/core/src/domain/manager/persistent-state/`；若实现时并入 manager/session-kkv 亦符合判据，属 spec 拍板 3 的允许调整范围。 |
| G-8 | `packages/core/src/infra/llm-protocol` 留 infra 文件实测 21 个（含 request-abort 本体与 index 外全部机制件），spec 变更点 5 写「约 12 文件」，为粗估差异，逐文件落点以本底账为准。 |
| G-9 | `packages/core/src/domain/provider/logic/assert-saved-model-uuid.ts`、`packages/core/src/domain/provider/logic/infer-llm-protocol-from-model-id.ts` 被 service/persistent-state 值级消费，落 manager/provider 后 service→manager 引用走 R5 合法；若实现时改为 model/provider 纯件则 persistent-state 的消费需改道，本底账按协调 repo 的事实归 manager。 |
| G-10 | 2026-12-06 第二轮脚本核对报「domain 下有文件在底账里没出现」，但其核对脚本自身崩溃、**未产出任何文件清单**，错误原文：`[eval]:1 const <eof>` —— `Unexpected token \`<eof>\`. Expected yield, an identifier, [ or {` / `SyntaxError: Unexpected end of input at makeContextifyScript (node:internal/vm:185:14) ...` / `Node.js v22.22.0`。即传给 `node -e` 的代码片段为空串、语法级失败，属核对工具链问题，非底账缺漏。按「清单为空但脚本报错」的指示将错误原文记档于此。撰写者当日复核：`grep -c '^\| packages/core/src/domain/'` = 300、与 `find packages/core/src/domain -name "*.ts"`（实测 300）双向 `comm` 比对零差异，infra 六目录 79 文件双向零差异、表 c service 路径全部实存——**无需补行**；请重跑修复后的核对脚本（注意其按相对仓库根完整路径匹配，与本底账现行格式一致）。**同日第二轮核对原样复现同一报错**（清单仍为空），撰写者再次实跑双向比对（`grep '^\| packages/core/src/domain/'` 取 300 行 vs `find` 实测 300 文件，前缀归一后 `comm` 双向零差异）确认底账覆盖完整，本条不再重复追加。**第三轮核对亦原样复现同一报错**（仍无清单），第三轮双向比对同样零差异（300 vs 300）——连续三轮同因崩溃且零差异，结论不变：底账无缺漏，核对脚本未修复前重跑必然复现，后续同报错不再逐轮记档。 |
