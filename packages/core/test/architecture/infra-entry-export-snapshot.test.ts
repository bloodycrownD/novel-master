/**
 * T-L8（spec 变更点 6）：driver 层入口与 `./model/chat/presentation/*` 通配入口的
 * 导出符号快照。基准全部是逐符号列死的契约快照。layer-exports（2026-12-08）重排：
 * llm-protocol / sksp / sksp-node / tdbc 锚点随 exports 键改挂 `./driver/*`（tdbc 面
 * 随根出口 Tdbc 族并入扩到 12 符号、sksp 的 SkspFactory 挪 factory 后 7 符号）；
 * `./tokenizer` 与 `./nmtp` 收敛契约合并为 `./driver/nmtp`（计数契约与驱动注册面 12 符号；
 * 对象装配后模块级单例 TokenizerFamilyRegistry 撤销，驱动注册面值导出改类
 * FamilyRegistryContainer，13 符号）；
 * `./log` 键并入 common 单出口——其 6 符号（含 4 个类型，runtime 快照锁不住）改由
 * COMMON_FACE_CONTRACT 对 common/index.ts 的具名导出全集 AST 锁覆盖（47 符号——
 * 漏网归位后 AbortScopeFactory / RequestAbort 两件取消机制件并入，比 log 单面更强）；
 * presentation 锚点改 `./model/chat/presentation/*` 且撤
 * rollback-confirm 桶（apps 零消费撤键，3 桶仍逐文件逐符号锁死）。守卫形态不变：
 * 逐符号列死、多导出/漏导出都红、`export * from` 递归展开由同一解析器跑，
 * 符号集合精确相等（不多不少）。
 *
 * 漏网归位（2026-12-08）：llm-protocol 的 DebugFetch 系宿主侧装配件（驱动包零
 * 消费），收回 `@novel-master/core` 根启动面——本基准随撤该符号（该入口面仍
 * 逐符号锁死，根面由 T-L9 main-entry 快照同步收编）。
 *
 * public 入口的 runtime 面另有 test/package-exports 快照守（T-L9）+ src/dist 双向比对，
 * 此处补快照锁不住的类型面与 src 侧 AST 形态。入口路径从 package.json exports 值反推
 * （exports 指 dist/api/*、桶落 src/api/*，旧值形态经 MOVED_TREES 回推 src/internal/）；
 * 基准符号清单写死。
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");

const PKG = JSON.parse(readFileSync(join(CORE_ROOT, "package.json"), "utf8")) as { exports: Record<string, { import: string }> };

/**
 * driver 层入口的契约快照（driver-system 一轮重录，A.2/A.3：端口、错误类、登记表直接住
 * api/driver/<种类>.ts，不从内部转出）。逐条去处（删掉的导出都有去向）：
 * - `./driver/llm-protocol` 整桶退役：LlmProtocolKind 等数据类型随 A.3 进 `api/model/llm`，
 *   LlmSseTransport 拆成两端传输实现（桌 fetch / 手机原生优先回落 XHR），共用分行、拼接、
 *   整流小工具进 `api/common/net`——该入口不再存在，撤键由 exports-resolve-api 的
 *   removedKeys 探针钉住；
 * - `./driver/sksp-node`（SkspNodeFactory / SkspRowBinary）并进 `driver/driver-kit/sksp-node`
 *   （驱动小包共用实现底座，不是对外接口），runtime 面由 public-subpath-allowlist 的
 *   driver/driver-kit/sksp-node 快照锁；
 * - `./driver/sksp`：BaseSqliteSecretStore 出口进 `driver/driver-kit/sksp`；端口/错误/登记表
 *   定义体逐字搬入入口文件，新增 SkspDriver / SkspErrorCode；EnvSecretStoreLike 随录
 *   （端口真源自 api/model/sksp 归位到入口文件旁，定义体住入口文件即成入口导出——
 *   core-set.port 的 skspEnv 条目与 sksp-startup 的 createEnvSecretStore 消费）；
 * - 2026-12-25 sksp → secret-cipher 更名一轮重录：入口 `./driver/sksp` 更名
 *   `./driver/secret-cipher`（src/api/driver/sksp.ts → secret-cipher.ts），出口收为
 *   SecretCipher / SecretCipherDriver / SecretCipherRegistry 三符号；SkspError /
 *   SkspErrorCode / EnvSecretStoreLike / SecretStore / SkspCryptoStrategy 随更名从 src
 *   移除（错误面改走 AppError 的 SECRET_* 键），驱动底座更名 `driver/driver-kit/secret-cipher-node`。
 * - `./driver/tdbc`：AsyncMutex / TdbcBindings / TdbcOpen 出驱动出口（A.5-3，进
 *   `api/common`），SqlValue/Row/ExecuteResult/BatchResult/OpenOptions/TdbcConnection/
 *   TdbcDriver 定义体落入口文件，新增 TdbcErrorCode；
 * - `./driver/transport`（新，A.1 网络传输驱动）与 `./driver/cloud-sync`（ObjectStorageRegistry
 *   登记表落位后不再是无值类型面）随 `./driver/*` 通配键出，一并逐符号锁死。
 * 守卫形态与强度不变：仍是逐符号列死、多导出/漏导出都红。
 */
const INFRA_ENTRY_PRE_CONTRACT: Record<string, string[]> = {
    "./driver/tdbc": [
        "BatchResult",
        "ExecuteResult",
        "OpenOptions",
        "Row",
        "SqlValue",
        "TdbcConnection",
        "TdbcDriver",
        "TdbcError",
        "TdbcErrorCode",
        "TdbcRegistry",
    ],
    "./driver/secret-cipher": [
        "SecretCipher",
        "SecretCipherDriver",
        "SecretCipherRegistry",
    ],
    "./driver/transport": [
        "HttpTransport",
        "SseByteHandler",
        "SsePostParams",
        "TransportRegistry",
        "TransportTimeoutError",
    ],
    "./driver/cloud-sync": [
        "CloudSyncStorageFactory",
        "CloudSyncStorageProbe",
        "ObjectStorageHeadResult",
        "ObjectStoragePort",
        "ObjectStorageRegistry",
    ],
};

/**
 * common 单出口的具名导出全集 AST 锁（layer-exports 后 errors/log/i18n/事件/开关/
 * Serialization/SQL 模板/AbortError 并入）。runtime 快照（T-L9）锁不住类型导出，
 * 本清单逐符号锁死含类型在内的全面——原 `./log` 锚的 6 符号是其子集，强度只增不减。
 * 2026-12-09 纯函数收敛第二轮新增 40 符号：agent / chat / tool / prompt / search /
 * skills / smart-sort-rule / tokenizer / vfs / cloud-sync 十域纯零件（原服务端口的
 * 纯函数成员改直接导出，零件本体随 api 定义住 ./agent/ 等子目录），apps 生产消费
 * 实证后随 barrel 出。
 * 47 符号（2026-12-09 随 core-common-merge / internal-symbol-homing 换底）：update-check
 * 全家（UpdateCheck / UpdateCheckData / FetchFn）与 SqliteBackupHeader、
 * userVfsUnifiedToolTurnFlag 按 layer-exports-plan §3.1 表格拍板「cmn 新增转出」随
 * api/common barrel 出（apps 生产消费实证：desktop update-check.service / db-backup.service /
 * handlers/vfs / create-desktop-runtime 与 mobile updates/files/storage 各域共 8 处具名
 * import @novel-master/core/common），不随「根停转」收窄。
 *
 * 48 符号（2026-12-11 随 service-rules spec §1.3/§七 桶瘦身重建基准）：十域业务零件
 * 36 符号收回 internal（经服务成员暴露）+ SqlTemplateParser/SqliteBackupHeader/
 * userVfsUnifiedToolTurnFlag 三条桶转出撤除；留任面 = 根横向工具 + tokenizer 四件 +
 * update-check 全家 + 取消三件 + 错误/日志/i18n 面。diff 逐条过目：只撤零增。
 *
 * 70 符号（2026-12-13 随 driver-system 一轮重录）：驱动出口撤出的通用件并入——
 * AsyncMutex / TdbcBindings / TdbcOpen / ParsedTdbcUrl（tdbc 出口撤，A.5-3）、
 * EncodingRegistry / EncodingHandle / TokenizerFamilyResolver / HeuristicTokenCounter /
 * CHARACTERS_PER_TOKEN_RATIO（nmtp 出口撤，A.3）、net/ 段十件 HttpUtil / DebugFetch /
 * SseDispatch / SseChunkEmitter / DEFAULT_TICK_MS / SseDataLine / SseLineBuffer /
 * StreamWatchdog / STREAM_IDLE_TIMEOUT_MS / ToolArguments（A.3 协议 logic 平移）。
 *
 * 71 符号（2026-12-13 驱动收口随录）：驱动不再取服务登记表后，promptUsage 对驱动
 * 收窄成 `./driver/nmtp` 的 TokenizerPromptUsage 两方法，未装配兜底件
 * TokenizerTextCount 改由本出口出。
 *
 * 89 符号（2026-12-18 随 common 归位重录）：common 根下散文件搬进子目录后出口名不变，
 * 另多转出 Outcome 四分支（Completed / Failed / Cancelled / Replaced）、两个端口类型
 * （KkvService / SessionKkvService，类型本体在 api/model）、工作区计算（WorkplaceEval /
 * WorkplaceLabels）、ChangeNotifier 与 zip 上限常量、Zip 解析件（ZipParse / ZipBuild /
 * ZipCentralDir / ZipFilenameDecode / ZipLimits / DEFAULT_ZIP_LIMITS）。
 * MessageCatalog 仍在清单里：两端 i18n 文案文件从本出口取它。
 *
 * 90 符号（2026-12-25 随录）：cancel/in-flight-request.ts 进公共层后随 barrel 出
 * InFlightRequest（在途请求契约，MCP / 模型请求测试与生产共用）。
 */
const COMMON_FACE_CONTRACT: Record<string, string[]> = {
    "src/api/common/index.ts": [
        "AbortError",
        "AbortScopeFactory",
        "AppError",
        "AppErrorOps",
        "AssertionError",
        "AsyncMutex",
        "CHARACTERS_PER_TOKEN_RATIO",
        "CORE_CATALOGS",
        "Cancelled",
        "ChangeNotifier",
        "ChunkCount",
        "Coerce",
        "Completed",
        "Concurrency",
        "DEFAULT_TICK_MS",
        "DEFAULT_ZIP_LIMITS",
        "DateTime",
        "DebugFetch",
        "Encoding",
        "EncodingHandle",
        "EncodingRegistry",
        "ErrorCodes",
        "ErrorGuards",
        "ErrorKey",
        "ErrorMessage",
        "Errors",
        "EventSubscription",
        "Failed",
        "FetchFn",
        "FrontMatter",
        "Guards",
        "HeuristicTokenCounter",
        "HttpUtil",
        "InFlightRequest",
        "IncrementalTokenCounter",
        "Interrupt",
        "Kkv",
        "KkvService",
        "LazyRegistry",
        "LogFactory",
        "LogFileEntry",
        "LogFilePolicy",
        "LogLevel",
        "LogRecord",
        "Logger",
        "MessageCatalog",
        "MessageLike",
        "Number",
        "OpenAiStyleMessageCount",
        "Outcome",
        "ParsedTdbcUrl",
        "Path",
        "RegistryAccessor",
        "RegistryRow",
        "Replaced",
        "RequestAbort",
        "Result",
        "STORAGE_BYTES",
        "STREAM_IDLE_TIMEOUT_MS",
        "SerializationParseText",
        "SerializationStringifyText",
        "SessionKkvPort",
        "SimpleEventBus",
        "SlidingTokenRate",
        "SseChunkEmitter",
        "SseDataLine",
        "SseDispatch",
        "SseLineBuffer",
        "StreamWatchdog",
        "TdbcBindings",
        "TdbcOpen",
        "Text",
        "TokenFormat",
        "TokenizerFamilyResolver",
        "TokenizerTextCount",
        "ToolArguments",
        "UpdateCheck",
        "UpdateCheckData",
        "WorkplaceEval",
        "WorkplaceLabels",
        "ZIP_MAX_ENTRY_COUNT",
        "ZIP_MAX_ENTRY_PATH_LEN",
        "ZIP_MAX_UNCOMPRESSED_BYTES",
        "ZipBuild",
        "ZipCentralDir",
        "ZipFilenameDecode",
        "ZipLimits",
        "ZipParse",
        "assert",
        "createTranslator",
    ],
};

/** 第一步平移进 src/internal/ 的子树（package.json exports 的 dist 值未随步改，按此表回推 src 落点）。 */
const MOVED_TREES = new Set(["domain", "infra", "bootstrap", "generated", "common", "errors", "i18n"]);

/**
 * 分词器收敛拍板改面的入口（core spec `public/tokenizer`/`public/nmtp` 变更点）：基准是
 * 收敛后的契约快照，逐符号列死——再多导出或漏导出都红。driver-system 一轮重录（A.3）：
 * FamilyRegistryContainer 管理器类删除、由导出常量 TokenizerRegistry 取代（成员
 * driverName/mount/forFamily 逐字搬成常量成员；approximation 默认估算成员 2026-12-13 删除——估算是被复用的原子能力，归管理器层）；EncodingRegistry /
 * EncodingHandle / TokenizerFamilyResolver / CHARACTERS_PER_TOKEN_RATIO 出驱动出口
 * （进 `api/common`，字符折算比率 common 本就有一份）；新增 TokenCounterKind /
 * TokenCounterModelContext / MountTokenizerFamilyRegistryDeps 类型。驱动收口随录
 * （2026-12-13）：驱动不再取核心包服务登记表与模型层，计数消息契约 ChatTokenMessage
 * 与 promptUsage 窄口 TokenizerPromptUsage 自本入口转出。
 */
const INFRA_ENTRY_CONTRACT_SNAPSHOT: Record<string, string[]> = {
    // 原 ./tokenizer + ./nmtp 两键的收敛契约，layer-exports 后计数契约与驱动注册面
    // 并入 ./driver/nmtp（数据契约 3 型走 model/tokenizer、读口 6 件走 service/tokenizer、
    // 增量计数器构造走 @novel-master/core/common 的 IncrementalTokenCounter.create
    // 方法、类型走 model/tokenizer——那些出口的 runtime 面由 T-L9 快照守）。
    "./driver/nmtp": [
        "ChatTokenMessage",
        "MountTokenizerFamilyRegistryDeps",
        "TokenChunkCachePort",
        "TokenCountCancelledError",
        "TokenCountReading",
        "TokenCounter",
        "TokenCounterFactory",
        "TokenCounterFactoryDeps",
        "TokenCounterKind",
        "TokenCounterModelContext",
        "TokenizerFamily",
        "TokenizerPromptUsage",
        "TokenizerRegistry",
    ],
};

const PRESENTATION_KEY = "./model/chat/presentation/*";
/** presentation 通配入口的契约快照（文件清单 + 逐文件符号面；原 git 标签基准的替身）。
 * rollback-confirm 桶 apps 零消费撤键（RollbackMode 类型形态随 model/chat、
 * RollbackConfirmView 值随 service/chat），文件清单相应 4→3；core-common-merge 后
 * tool-summary 拆出实现本体 tool-summary-format.ts（tool-summary.ts 改薄桶转出），
 * 文件清单回到 4。 */
const PRESENTATION_FILES = ["attachment-chip.ts", "chip-keys.ts", "tool-result-view.ts", "tool-summary-format.ts", "tool-summary.ts"];
/**
 * api/model 改为转出薄桶（实现本体迁回 internal/domain/component/chat/presentation/），
 * 通配出口整面转出（export *）：重组前该子路径直接指向实现文件本体，每文件符号面
 * 必须与重组前逐符号一致，不收窄。守卫形态不变：逐文件逐符号列死，多导出/漏导出都红。
 */
const PRESENTATION_CONTRACT: Record<string, string[]> = {
    "attachment-chip.ts": ["AttachmentChip", "AttachmentChipDescriptor", "StatusChipLabelOptions"],
    "chip-keys.ts": ["CHIP_TEMPLATE_KEY", "CHIP_BARE_KEY", "CHIP_ACTION_KEYS"],
    "tool-result-view.ts": ["ToolResultView", "ToolResultViews"],
    "tool-summary-format.ts": ["ToolInput", "ToolSummary", "ToolCallSummarySource"],
    "tool-summary.ts": ["ToolSummary"],
};

/** package.json exports 值（dist/api 镜像 src/api 结构）反推当前入口的 src 落点；MOVED_TREES 回推仅兜底旧值形态。
 * layer-exports 后 driver 层入口是 `./driver/*` 通配键的代表实例（exports 表无字面键）：
 * 键不命中时按「通配键尾段代入 target 的 *」展开再反推。 */
function entrySrcRel(key: string): string {
    const direct = PKG.exports[key]?.import;
    let value = direct;
    if (value == null) {
        const wildcard = Object.keys(PKG.exports).find((k) => k.endsWith("/*") && key.startsWith(k.slice(0, -1)));
        assert.ok(wildcard != null, `package.json exports 缺少入口 ${key}（也无匹配的通配键）`);
        value = PKG.exports[wildcard].import.replace("*", key.slice(wildcard.length - 1));
    }
    const srcRel = value.replace(/^\.\//, "").replace(/^dist\//, "src/").replace(/\.js$/, ".ts");
    if (existsSync(join(CORE_ROOT, srcRel))) return srcRel;
    const m = srcRel.match(/^src\/([^/]+)\/(.*)$/);
    const internalRel = m != null && MOVED_TREES.has(m[1]) ? `src/internal/${m[1]}/${m[2]}` : null;
    assert.ok(internalRel != null && existsSync(join(CORE_ROOT, internalRel)), `入口 ${key} 的 src 文件不存在：${srcRel}（api/internal 重组后 exports 应指 dist/api/*、桶应落 src/api/*；此失配说明收口未完成或 exports 值被改坏）`);
    return internalRel;
}

/** package.json exports 值反推当前入口的导出符号集合 */
function currentEntryNames(key: string): string[] {
    return exportedNames(fsSource(), entrySrcRel(key));
}

interface EntrySource {
    read(pkgRel: string): string;
    resolve(fromPkgRel: string, spec: string): string | null;
}

function makeResolver(exists: (pkgRel: string) => boolean) {
    return (fromPkgRel: string, spec: string): string | null => {
        if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) return null;
        const base = spec.startsWith("@/") ? posix.join("src", spec.slice(2)) : posix.normalize(posix.join(posix.dirname(fromPkgRel), spec));
        const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base + ".ts", posix.join(base, "index.ts")];
        return candidates.find((c) => exists(c)) ?? null;
    };
}

function fsSource(): EntrySource {
    const exists = (pkgRel: string) => existsSync(join(CORE_ROOT, pkgRel));
    return { read: (pkgRel) => readFileSync(join(CORE_ROOT, pkgRel), "utf8"), resolve: makeResolver(exists) };
}

/** 入口文件（含递归 export *）的导出符号名集合 */
function exportedNames(src: EntrySource, pkgRel: string, seen = new Set<string>()): string[] {
    assert.ok(seen.size === 0 || !seen.has(pkgRel), `export * 循环：${pkgRel}`);
    seen.add(pkgRel);
    const sf = ts.createSourceFile(pkgRel, src.read(pkgRel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const names: string[] = [];
    for (const st of sf.statements) {
        if (ts.isExportDeclaration(st)) {
            if (st.exportClause == null) {
                const spec = st.moduleSpecifier != null && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
                const target = spec == null ? null : src.resolve(pkgRel, spec);
                assert.ok(target != null, `export * 目标解析不到：${pkgRel} -> ${spec}`);
                names.push(...exportedNames(src, target, seen));
            } else if (ts.isNamedExports(st.exportClause)) {
                for (const el of st.exportClause.elements) names.push(el.name.text);
            } else if (ts.isNamespaceExport(st.exportClause)) {
                names.push(st.exportClause.name.text);
            }
        } else if (ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
            if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) names.push(d.name.getText(sf));
            else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && st.name) names.push(st.name.text);
        }
    }
    return names;
}

function sorted(names: string[]): string[] { return [...names].sort(); }

describe("exports 入口导出符号快照（T-L8）", () => {
    it("driver 层入口与 common 单出口的导出符号与契约快照逐符号一致（4 个 driver 入口 + nmtp 收敛契约 + common 全面；llm-protocol/sksp-node 桶随 driver-system 退役）", () => {
        for (const [key, expected] of Object.entries(INFRA_ENTRY_PRE_CONTRACT)) {
            assert.deepEqual(sorted(currentEntryNames(key)), sorted(expected), `入口 ${key} 导出符号面与契约快照不一致（+当前 -快照）`);
        }
        for (const [key, expected] of Object.entries(INFRA_ENTRY_CONTRACT_SNAPSHOT)) {
            assert.deepEqual(sorted(currentEntryNames(key)), sorted(expected), `入口 ${key} 导出符号面与收敛后契约快照不一致（+当前 -快照）`);
        }
        for (const [face, expected] of Object.entries(COMMON_FACE_CONTRACT)) {
            assert.deepEqual(sorted(exportedNames(fsSource(), face)), sorted(expected), `${face} 具名导出全集与契约快照不一致（+当前 -快照）`);
        }
    });

    it("./domain/chat/presentation/* 通配入口的子路径与导出符号面逐文件与契约快照一致", () => {
        const value = PKG.exports[PRESENTATION_KEY].import.split("*")[0].replace(/^\.\//, "").replace(/^dist\//, "src/").replace(/\/$/, "");
        const m = value.match(/^src\/([^/]+)\/(.*)$/);
        const internalValue = m != null && MOVED_TREES.has(m[1]) ? `src/internal/${m[1]}/${m[2]}` : value;
        const curDir = existsSync(join(CORE_ROOT, value)) ? value : internalValue;
        assert.ok(existsSync(join(CORE_ROOT, curDir)), `presentation 通配入口的 src 目录不存在：${curDir}（layer-exports 后应落 src/api/model/chat/presentation；此失配说明收口未完成或 exports 值被改坏）`);
        const curFiles = readdirSync(join(CORE_ROOT, curDir)).filter((f) => f.endsWith(".ts")).sort();
        assert.deepEqual(curFiles, PRESENTATION_FILES, `presentation 通配入口的子路径集合变了（当前目录 ${curDir}）`);
        for (const file of PRESENTATION_FILES) {
            const curNames = exportedNames(fsSource(), posix.join(curDir, file));
            assert.deepEqual(sorted(curNames), sorted(PRESENTATION_CONTRACT[file]), `presentation 子入口 ${file} 导出符号面与契约快照不一致（+当前 -快照）`);
        }
    });
});
