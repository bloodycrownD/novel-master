/**
 * 通用工具公开出口（`@novel-master/core/common`）：路径、时间、编码、序列化、
 * 事件、格式化、文案翻译等横向工具，及错误通道、日志、i18n 与统一取消错误
 * 构造器（layer-exports-plan §3 cmn 段——原 `./errors` / `./log` / `./i18n` 键的
 * 全部符号并入本出口）。
 *
 * 本目录根下只留本出口，其余都在子目录：真工具住 `./util/`，错误通道住 `./errors/`、
 * 日志住 `./log/`、i18n 运行时住 `./i18n/`、工作区计算住 `./workplace/`、更新检查住
 * `./update-check/`、数据库驱动接线住 `./tdbc/`、事件总线住 `./events/`。
 *
 * i18n 的两份生成文案目录不并进本 barrel（不拉 yaml）：仍走
 * `@novel-master/core/common/i18n/catalog/chat` 与
 * `@novel-master/core/common/i18n/catalog/settings` 两个固定深键。
 *
 * update-check 链路（UpdateCheck）与取消机制三件（AbortError /
 * AbortScopeFactory / RequestAbort）定义体已平移进本目录随 barrel 出；
 * internal 各域零件一律不经本桶转出（service-rules spec §1.3：桶对 internal
 * 的 import 归零，消费改走 internal 直引或对应服务成员）。
 *
 * @module api/common
 */

// —— 真工具段（api/common/util）——
export { Coerce } from "./util/coerce.js";
export { Guards } from "./util/guards.js";
export { Concurrency } from "./util/concurrency.js";
export { Text } from "./util/text.js";
export { Number, STORAGE_BYTES } from "./util/number.js";
export { DateTime } from "./util/datetime.js";
export { Path } from "./util/path.js";
export { Encoding } from "./util/encoding.js";
export { Errors } from "./errors/index.js";
export { Kkv } from "../model/kkv/kkv.js";
export type { KkvService } from "../model/kkv/kkv.js";
export type { SessionKkvPort } from "../model/session-kkv/session-kkv.js";
export { TokenFormat } from "./tokenizer/token-format.js";
// —— 启发式 token 估算段（api/common/token-estimate）：九桶分类、特征提取与
// 无状态估算，两端可用；在线拟合住 internal/infra/token-estimator，不进公开面。
export { TokenFeatureBuckets, TOKEN_ESTIMATE_BUCKETS } from "./token-estimate/token-feature-buckets.js";
export type { TokenEstimateBucket, TokenEstimateRates, TokenFeatureVector, TokenEstimateToolView, TokenEstimateRequestView } from "./token-estimate/token-feature-buckets.js";
export { FrontMatter } from "./util/front-matter.js";
export { assert, AssertionError } from "./util/assert.js";
export { SimpleEventBus } from "./events/simple-event-bus.js";
export { ChangeNotifier } from "./util/change-notifier.js";
export type { EventSubscription } from "../model/events/event-subscription.js";
export { SerializationParseText } from "./serialization/serialization-parse-text.js";
export { SerializationStringifyText } from "./serialization/serialization-stringify-text.js";

// —— 数据库驱动接线段（api/common/tdbc）：给各数据库驱动包和两端用的连接接线。
export { AsyncMutex } from "./util/concurrency.js";
export { TdbcBindings } from "./tdbc/tdbc-bindings.js";
export { TdbcOpen, type ParsedTdbcUrl } from "./tdbc/tdbc-open.js";

// —— 登记表引擎段（spec di §总体方案「引擎」）：核心包 CoreServices 与手机端 Container
// 共用的懒登记表引擎；行表两端各一张，不在此处（引擎不知道任何业务）。
export { LazyRegistry } from "./registry/lazy-registry.js";
export type { RegistryAccessor, RegistryRow } from "./registry/registry.port.js";

// —— tokenizer 段（service-rules spec §1.1 裁决③留任：tokenizer 机制件，消费方
// 为核心内部 + 两个 tokenizer 驱动包，驱动包必须能从公开面取用；定义体平移进
// 本目录 tokenizer/，对 internal 的边清零）：
export { ChunkCount } from "./tokenizer/chunk-count.js";
export { OpenAiStyleMessageCount } from "./tokenizer/open-ai-style-message-count.js";
export { IncrementalTokenCounter } from "./tokenizer/incremental-token-counter.js";
export { SlidingTokenRate } from "./tokenizer/sliding-token-rate.js";
// 驱动系统整改：promptUsage 服务对驱动收窄成 TokenizerPromptUsage 两方法后，驱动的
// 未装配兜底（与 core promptUsage 行同源零件）要取本件（驱动系统收口：驱动不取服务登记表）。
export { TokenizerTextCount } from "./tokenizer/tokenizer-text-count.js";
// 驱动系统整改：编码表注册中心、家族解析、启发式估算计数器与折算比是驱动小包
// 与三端共用的通用件，自驱动出口 @novel-master/core/driver/nmtp 移到本出口。
export { CHARACTERS_PER_TOKEN_RATIO } from "./tokenizer/heuristic-token-count.js";
export { HeuristicTokenCounter } from "./tokenizer/heuristic-token-counter.js";
export { EncodingRegistry, type EncodingHandle } from "./tokenizer/encoding-registry.js";
export { TokenizerFamilyResolver } from "./tokenizer/tokenizer-family-resolver.js";

// —— 网络传输零件段（driver-system spec A.3）：原 internal/infra/llm-protocol/logic
// 里平台无关的纯函数平移进本目录 net/；核心包协议解析与两端传输实现（fetch 版、
// 原生优先回落 XHR 版）共用的 HTTP、分行、分发与整流小工具。`FetchFn` 不从本桶
// 出（update-check 的同名 `FetchFn` 已占此名，两者同形）；要指名时走
// `@novel-master/core/driver/transport` 的 `SsePostParams` 或本目录子路径。
export { HttpUtil } from "./net/http-util.js";
export { DebugFetch } from "./net/debug-fetch.js";
export { SseDispatch } from "./net/sse-dispatch.js";
export { SseChunkEmitter, DEFAULT_TICK_MS } from "./net/sse-chunk-emitter.js";
export { SseDataLine } from "./net/sse-data-line.js";
export { SseLineBuffer } from "./net/sse-line-buffer.js";
export { StreamWatchdog, STREAM_IDLE_TIMEOUT_MS } from "./net/stream-watchdog.js";
export { ToolArguments } from "./net/tool-arguments.js";

// —— 更新检查段（api/common/update-check）：desktop `update-check.service` / mobile `check-for-updates` 两端平台壳经本出口消费。
export { UpdateCheck, type FetchFn, type UpdateCheckData } from "./update-check/update-check.js";

// —— 错误通道段（原 @novel-master/core/errors 面并入）——
export { Result } from "./errors/result.js";
// Interrupt 与 Outcome 同源（errors/outcome.ts 唯一权威定义处），
// 是 apps 的公开消费类型，随 Outcome 一起出公开面。
export { Outcome, Completed, Failed, Cancelled, Replaced, type Interrupt } from "./errors/outcome.js";
export { AppError, AppErrorOps } from "./errors/app-error.js";
// ErrorGuards.domainOf 是域判定唯一入口；DOMAIN_RANGES 段表留在 errors/domain.ts，
// 供 core 内部守卫与 test 引用，不进公开面。
export { ErrorGuards } from "./errors/error-guards.js";
// ErrorKey / ErrorNumber 两个类型定义在 error-codes.ts；ErrorNumber 零外部引用，收敛回 internal。
export { ErrorCodes, type ErrorKey } from "./errors/error-codes.js";
// 统一取消错误构造器（layer-exports-plan 修订 B1①）：abort 桶注释本就承诺
// 错误判定走错误通道，构造器归 common 错误段；定义体已平移进本目录
// （service-rules spec §1.1）。
export { AbortError } from "./errors/abort-error.js";
// 取消作用域创建件（layer-exports 漏网归位）：apps 的业务 service / ipc 直接
// 消费 create / fromController / bailedInterrupt，不是装配输入；定义体已平移
// 进本目录 cancel/（spec §1.1）。
export { AbortScopeFactory } from "./cancel/abort-scope-factory.js";
export type { InFlightRequest } from "./cancel/in-flight-request.js";
// 取消形状错误的判定件（layer-exports 漏网归位）：isAbortLikeError / isAborted 是
// 不带业务含义的取消机制件（11 个驱动包零消费，apps 业务 ipc / service 消费）；
// 定义体已平移进本目录 cancel/（spec §1.1）。
export { RequestAbort } from "./cancel/request-abort.js";

// —— 日志段（原 @novel-master/core/log 面并入）——
// `Logger` 是 spec A1 公开面类型：mobile 端 `AppLog` 的导出推断类型
// 引用它，declaration emit 必须能具名（TS2883）。
export { LogFactory, LogFilePolicy } from "./log/index.js";
export type { Logger, LogFileEntry, LogLevel, LogRecord } from "./log/index.js";

// —— 文案翻译段（原 @novel-master/core/i18n 面并入）——
export { createTranslator, type MessageCatalog, type MessageLike } from "./i18n/index.js";
export { CORE_CATALOGS } from "./i18n/index.js";
export { ErrorMessage } from "./i18n/index.js";

// —— 工作区规则评估与展示派生（纯计算）——
export { WorkplaceEval } from "./workplace/workplace-eval.js";
export { WorkplaceLabels } from "./workplace/workplace-labels.js";

// —— 通用 ZIP 工具段（api/common/zip）——
export { ZipBuild } from "./zip/zip-build.js";
export { ZipParse } from "./zip/zip-parse.js";
export { ZipCentralDir } from "./zip/zip-central-dir.js";
export { ZipFilenameDecode } from "./zip/zip-filename-decode.js";
export { ZIP_MAX_UNCOMPRESSED_BYTES, ZIP_MAX_ENTRY_COUNT, ZIP_MAX_ENTRY_PATH_LEN, DEFAULT_ZIP_LIMITS, type ZipLimits } from "./zip/zip-limits.js";
