/**
 * 通用工具公开出口（`@novel-master/core/common`）：路径、时间、编码、序列化、
 * 事件、格式化、文案翻译等横向工具，及错误通道、日志、i18n 与统一取消错误
 * 构造器（layer-exports-plan §3 cmn 段——原 `./errors` / `./log` / `./i18n` 键的
 * 全部符号并入本出口）。
 *
 * 定义本体已从 internal 平移进本目录：横向工具住本目录根，错误通道住
 * `./errors/`、日志住 `./log/`、i18n 运行时住 `./i18n/`（common 与 internal
 * 不再有成对目录）。
 *
 * i18n 的两份生成文案目录不并进本 barrel（不拉 yaml）：仍走
 * `@novel-master/core/common/i18n/catalog/chat` 与
 * `@novel-master/core/common/i18n/catalog/settings` 两个固定深键。
 *
 * 单一功能域机制随 apps 消费转出：update-check 链路（UpdateCheck）定义已
 * 平移进本目录随 barrel 出；SQL 模板解析（SqlTemplateParser）、备份头
 * 格式断言（SqliteBackupHeader）与 userVfs 开关
 * （userVfsUnifiedToolTurnFlag）定义仍在 internal 各域原处，经守卫例外表
 * common 条目登记后从本出口转出（两端 apps 具名消费）。
 *
 * @module api/common
 */

// —— 横向工具段（原 internal/common 各类别文件，已平移至本目录）——
export { Coerce } from "./coerce.js";
export { Guards } from "./guards.js";
export { Concurrency } from "./concurrency.js";
export { Text } from "./text.js";
export { Number, STORAGE_BYTES } from "./number.js";
export { DateTime } from "./datetime.js";
export { Path } from "./path.js";
export { Encoding } from "./encoding.js";
export { Errors } from "./errors.js";
export { Kkv } from "./kkv.js";
export { TokenFormat } from "./token-format.js";
export { FrontMatter } from "./front-matter.js";
export { assert, AssertionError } from "./assert.js";
export { SimpleEventBus } from "./events.js";
export type { EventSubscription } from "./events.js";
export { SerializationParseText } from "./serialization/parse-text.js";
export { SerializationStringifyText } from "./serialization/stringify-text.js";

// —— 域零件段（2026-12-09 收敛）：原服务端口的纯函数成员改直接导出，零件本体
// 随 api 定义住 ./agent/ ./chat/ ./tool/ ./prompt/ ./search/ ./skills/
// ./smart-sort-rule/ ./tokenizer/ ./vfs/ ./cloud-sync/（带依赖的服务成员仍走
// 各域 service 出口，不经本桶）。
export { AgentYamlCodec } from "./agent/agent-yaml-codec.js";
export { AgentDefinitionWire } from "./agent/assess-agent-definition-wire.js";
export { DefaultAgentDefinition } from "./agent/build-default-agent-definition.js";
export { StoredConfigLabels, STORED_CONFIG_LABELS, AGENT_LIST_LABELS } from "./agent/labels.js";
export { BuiltinToolProbe } from "./agent/builtin-tool-probe.js";
export { composerAtPath } from "./chat/composer-at-path.js";
export { composerChips } from "./chat/composer-chips.js";
export { ComposerSendPolicy, type ComposerSendIntentInput, type ComposerSendIntent } from "./chat/composer-send-policy.js";
export { ChatLinkResolver } from "./chat/resolve-chat-link-target.js";
export { SkillToolRefResolver } from "./chat/skill-tool-ref.js";
export { MessageMetadata } from "./chat/message-metadata.js";
export { AttachmentScanner } from "./chat/attachment-scanner.js";
export { RollbackConfirmView } from "./chat/rollback-confirm.js";
export { MessageBodyText } from "./chat/message-body-text.js";
export { VfsToolFilePath } from "./tool/vfs-tool-file-path.js";
export { ThinkingContext } from "./prompt/apply-thinking-context-for-llm.manager.js";
export { AgentPromptLayoutValidate } from "./prompt/validate-agent-prompt-layout.js";
export { CurlImport } from "./search/curl-import.js";
export { SkillFrontMatterValues } from "./skills/with-skill-front-matter-values.js";
export { NewSkillDoc, type SkillDocBodyVariant } from "./skills/build-new-skill-doc.js";
export { SkillZip, type SkillZipPreview, type SkillZipPreviewError } from "./skills/preview-skill-zip.js";
export { SmartSortPattern } from "./smart-sort-rule/match-smart-sort-pattern.js";
export { SmartSortHighlight } from "./smart-sort-rule/split-smart-sort-highlight-segments.js";
export { PatternInput } from "./smart-sort-rule/parse-pattern-input.js";
export { ChunkCount } from "./tokenizer/chunk-count.js";
export { OpenAiStyleMessageCount } from "./tokenizer/count-openai-style-message.js";
export { IncrementalTokenCounter } from "./tokenizer/incremental-token-counter.js";
export { SlidingTokenRate } from "./tokenizer/sliding-token-rate.js";
export { EntryNameValidator } from "./vfs/validate-entry-name.js";
export { VfsErrorForUser } from "./vfs/format-vfs-error-for-user.js";
export { VfsZipPath } from "./vfs/vfs-zip-path.js";
export { VfsZipArchive } from "./vfs/vfs-zip-archive.js";
export { CloudSyncStatusParser } from "./cloud-sync/cloud-sync-status.js";

// update-check 链路（layer-exports-plan §3 cmn 段）：定义已平移进本目录，
// desktop `update-check.service` / mobile `check-for-updates` 两端平台壳经本出口消费。
export { UpdateCheck, type FetchFn, type UpdateCheckData } from "./update-check.js";

// SQL 模板解析随 common 转出（layer-exports-plan §3 cmn 段、守卫例外表 common 条目同段登记）：
// tdbc-conformance 套件 C10 经本出口取 `new SqlTemplateParser()` 跑 `#{...}` 模板用例。
/**
 * MyBatis 风格动态 SQL 模板解析（`#{...}` 与 `${...}`）。
 *
 * @remarks
 * `${name}` 会以原始字符串内联到 SQL，调用方必须自行做白名单或校验，避免注入风险。
 */
export { SqlTemplateParser } from "../../internal/infra/sql-template/index.js";

// 备份头格式断言（layer-exports-plan §3 cmn 段、守卫例外表 common 条目同段登记）：
// desktop `db-backup.service` 导入/导出前经本出口取 `SqliteBackupHeader.assert` 校验文件头。
export { SqliteBackupHeader } from "../../internal/infra/db-backup/index.js";

// userVfs 统一 tool turn 开关（layer-exports-plan §3 feature-flags 行 cmn 归位、
// 守卫例外表 common 条目同段登记）：desktop runtime 装配与 vfs ipc 经本出口读写。
export { userVfsUnifiedToolTurnFlag } from "../../internal/infra/config/user-vfs-unified-tool-turn.js";

// —— 错误通道段（原 @novel-master/core/errors 面并入）——
export { Result } from "./errors/either.js";
// Interrupt 与 Outcome 同源（errors/outcome.ts 唯一权威定义处），
// 是 apps 的公开消费类型，随 Outcome 一起出公开面。
export { Outcome, type Interrupt } from "./errors/outcome.js";
export { AppError, AppErrorOps } from "./errors/app-error.js";
// ErrorGuards.domainOf 是域判定唯一入口；DOMAIN_RANGES 段表留在 errors/domain.ts，
// 供 core 内部守卫与 test 引用，不进公开面。
export { ErrorGuards } from "./errors/guards.js";
// ErrorKey / ErrorNumber 两个类型定义在 error-codes.ts；ErrorNumber 零外部引用，收敛回 internal。
export { ErrorCodes, type ErrorKey } from "./errors/error-codes.js";
// 统一取消错误构造器（layer-exports-plan 修订 B1①）：abort 桶注释本就承诺
// 错误判定走错误通道，构造器归 common 错误段。
export { AbortError } from "../../internal/infra/abort/create-abort-error.js";
// 取消作用域创建件（layer-exports 漏网归位）：apps 的业务 service / ipc 直接
// 消费 create / fromController / bailedInterrupt，不是装配输入，随 AbortError
// 同住取消段。
export { AbortScopeFactory } from "../../internal/domain/component/abort/create-abort-scope.js";
// 取消形状错误的判定件（layer-exports 漏网归位）：isAbortLikeError / isAborted 是
// 不带业务含义的取消机制件（11 个驱动包零消费，apps 业务 ipc / service 消费），
// 随 AbortError / AbortScopeFactory 同住取消段。
export { RequestAbort } from "../../internal/infra/llm-protocol/logic/request-abort.js";

// —— 日志段（原 @novel-master/core/log 面并入）——
// `Logger` 是 spec A1 公开面类型：mobile 端 `AppLog` 的导出推断类型
// 引用它，declaration emit 必须能具名（TS2883）。
export { LogFactory, LogFilePolicy } from "./log/index.js";
export type { Logger, LogFileEntry, LogLevel, LogRecord } from "./log/index.js";

// —— 文案翻译段（原 @novel-master/core/i18n 面并入）——
export { createTranslator, type MessageLike } from "./i18n/index.js";
export type { MessageCatalog } from "./i18n.js";
export { CORE_CATALOGS } from "./i18n/index.js";
export { ErrorMessage } from "./i18n/index.js";
