# core-domain 三层重构搬迁台账

格式：编号 | 文件 | 一句话说明。编号沿用 move-map 表 a 的目录分组；本文件由各搬迁执行节点追加，勿覆盖他人行。

| 编号 | 文件 | 一句话说明 |
|---|---|---|
| 表a·compaction-conditions | packages/core/src/domain/compaction-conditions/{model,ports,triggers}/*（6 件） | git mv 纯移动：schema/类型/trigger 契约 → domain/model/compaction-conditions/，composite-trigger 与 visible-floor.trigger → domain/component/compaction-conditions/，token-ratio.trigger → domain/manager/compaction-conditions/；旧目录已删 |
| 表a·maintenance | packages/core/src/domain/maintenance/{,tasks/}（8 件） | git mv 纯移动：index 与 tasks/* 七件 → domain/manager/maintenance/，maintenance-registry.ts → infra/task-scheduler/（拆分待后续内容节点）；旧目录已删 |
| 表a·message-checkpoint | packages/core/src/domain/message-checkpoint/{logic,model,repositories}/*（17 件） | git mv 纯移动：编排十件 → domain/manager/message-checkpoint/，checkpoint-payload 与 rollback-error-guards → domain/component/message-checkpoint/，类型两件 → domain/model/message-checkpoint/，仓储端口与实现 → domain/repo/message-checkpoint/；旧目录已删 |
| 表a·workplace | packages/core/src/domain/workplace/{logic,model,repositories}/*（17 件） | git mv 纯移动：default-dir-rule 与 model 两件 → domain/model/workplace/，九件纯件 → domain/component/workplace/（rule-snapshot-codec.ts 单独进 domain/component/rule-snapshot-codec/），三件编排 → domain/manager/workplace/，仓储两件 → domain/repo/workplace/；旧目录已删 |
| 表a·abort | packages/core/src/domain/abort/{logic,model,ports}/*（6 件） | git mv 纯移动：create-abort-error → infra/abort/，其余五件（registry/scope 工厂、key、scope 契约、registry 端口）→ domain/component/abort/；旧目录已删 |
| 表a·character-card | packages/core/src/domain/character-card/{logic,model}/*（3 件） | git mv 纯移动：limits 常量与 character-card 类型 → domain/model/character-card/，to-md-tree → domain/component/character-card/；旧目录已删 |
| 表a·depth | packages/core/src/domain/depth/logic/*（2 件） | git mv 纯移动：depth-slice → domain/component/depth/，resolve-hide-message-range → domain/manager/depth/；旧目录已删 |
| 表a·events | packages/core/src/domain/events/model/*（1 件） | git mv 纯移动：event-types → domain/model/events/；旧目录已删 |
| 表a·feature-flags | packages/core/src/domain/feature-flags/（1 件） | git mv 纯移动：user-vfs-unified-tool-turn → infra/config/；旧目录已删 |
| 表a·format | packages/core/src/domain/format/（4 件） | git mv 纯移动：metrics-line/final-rate/token-anchor 三件 → domain/component/format/，sliding-token-rate → domain/component/common/；旧目录已删 |
| 表a·kkv | packages/core/src/domain/kkv/{model,ports,repositories}/*（4 件） | git mv 纯移动：kkv-entry 与 kkv-reader 端口 → domain/model/kkv/，仓储端口与实现 → domain/repo/kkv/；旧目录已删 |
| 表a·session-kkv | packages/core/src/domain/session-kkv/{logic,model,repositories}/*（5 件） | git mv 纯移动：file-cache-blob-codec → domain/component/session-kkv/，domains 常量与 entry 类型 → domain/model/session-kkv/，仓储端口与实现 → domain/repo/session-kkv/；旧目录已删 |
| 表a·session-run-state | packages/core/src/domain/session-run-state/{model,repositories}/*（3 件） | git mv 纯移动：类型 → domain/model/session-run-state/，仓储端口与实现 → domain/repo/session-run-state/；旧目录已删 |
| 表a·settings | packages/core/src/domain/settings/i18n/（1 件） | git mv 纯移动：keys → domain/component/settings/i18n/；旧目录已删 |
| 表a·usage | packages/core/src/domain/usage/{logic,model,repositories}/*（4 件） | git mv 纯移动：build-usage-record → domain/component/usage/，usage-record 类型 → domain/model/usage/，仓储端口与实现 → domain/repo/usage/；旧目录已删 |
