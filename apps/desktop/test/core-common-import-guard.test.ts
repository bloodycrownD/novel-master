/**
 * G-B 桌面半件守卫（service-rules spec §六 G-B）：src/main + shared + renderer 三面
 * 对 `@novel-master/core/common` 的具名取用限定在留任清单（横向工具 ∪ TokenFormat ∪
 * UpdateCheck ∪ tokenizer 四件 ∪ 取消三件 ∪ 错误/日志/i18n 面）。
 *
 * 真源单一（与手机端 chat-sessions-static-guard 的 G-B 半件同一口径）：允许集从 core
 * 桶 `packages/core/src/api/common/index.ts` 的 export 行**动态生成**——桶里还转出谁，
 * 谁就允许被具名 import。业务零件撤桶后清单自动收缩，本守卫保「不许再回来」：
 * 已撤符号（如 ComposerSendPolicy）一旦有人再写进 import，这里红。
 *
 * 扫描面（desktop 三面）：src/main + shared + renderer 全部 .ts/.tsx。test/ 不在扫描
 * 面（测试不算消费者，nm-code-style 口径，同 runtime-boundary.test.ts）。
 *
 * 管四种形态：
 *   1. `import { A }` / `import type { A }` / `import { type A }`：每个具名（含 inline
 *      type）必须在允许集内，清单外即红；
 *   2. `export { A } from …` 具名再导出同规则管——A2 判据在桌面端的收尾行
 *      （shared/logic/chat.ts 的撤除行）正是这个形态，只扫 import 会漏掉「经 shared
 *      再导出绕桶回来」这条路；
 *   3. `import * as ns` / `import type * as ns` / `export * [as ns]`：整桶取用没有
 *      具名可比对，一律红（防绕守卫）；
 *   4. `@novel-master/core/common/...` 深路径：绕桶取用，一律红——唯二例外是桶头注释
 *      明文放行的两个固定深键 `…/common/i18n/catalog/chat` 与 `…/catalog/settings`
 *      （i18n 两份生成文案目录不并进 barrel，spec G-B 真源口径对深键的既定契约）。
 *
 * 不设守卫的边（负责人裁决④）：main 对 `@novel-master/core/service|registry` 的直引是
 * 「应用 → 核心包服务」的合规方向，本守卫不碰——夹具里有对照样本证明不越界。
 *
 * 与既有守卫的关系（spec §六 盘点确认无同功能增量在 src/main 与 shared）：shared-logic-x1
 * 管的是 renderer 对**所有** core 说明符零直连——在 renderer 面上比本守卫更严（本守卫
 * 允许集里的符号 x1 也不放行），二者同向不冲突；renderer 留在本守卫扫描面是 spec §六
 * G-B 的定案口径，x1 若调整范围时「留任清单」这条门仍独立在位。src/main 与 shared 两面
 * 对 core/common 桶面的具名取用此前无任何守卫，是本件的增量。
 *
 * 「守卫有牙（反例样本）」：违规/合规样本合成内容过同一个判定函数，断言红绿双向
 * （同 runtime-boundary.test.ts 手法）；真源钉样断言 TokenFormat 在清单（夹具绿的
 * 前提）与 ComposerSendPolicy 不在清单（夹具红的前提），防止真源漂移让夹具恒真。
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

/** apps/desktop 根（本文件在 test/ 下）。 */
const DESKTOP_ROOT = fileURLToPath(new URL("..", import.meta.url));
const REPO_ROOT = path.resolve(DESKTOP_ROOT, "..", "..");
/** 真源：core 桶源文件（读 src 不读 dist——桶瘦身后 export 行即留任清单）。 */
const COMMON_BARREL = path.join(REPO_ROOT, "packages", "core", "src", "api", "common", "index.ts");
/** 桶头注释明文放行的两个固定深键（i18n 生成文案目录不并进 barrel，唯二例外）。 */
const SANCTIONED_DEEP_KEYS = new Set([
    "@novel-master/core/common/i18n/catalog/chat",
    "@novel-master/core/common/i18n/catalog/settings",
]);
/** 生产源码扫描根（test/ 豁免：测试不算消费者）。 */
const SCAN_ROOTS = ["src", "shared", "renderer"].map((dir) => path.join(DESKTOP_ROOT, dir));

/**
 * 从桶源码 export 行解析允许集：`export {A, type B} from "./x.js"` 与
 * `export type {C} from "./y.js"` 两种行形，逐名收进集合（inline type 前缀剥掉）。
 */
/** G-B 桶面钉样（复核补强 2026-12-11）：桶的 export 行全集钉死——原先允许集从桶
 *  export 行动态生成，「桶里加一行业务符号转出」会自动放行；钉样后桶面任何增删改
 *  一行都先红，合法的公开面变更改一行钉样即显式留痕（与 G-A 文件钉样同纪律）。 */
const PINNED_COMMON_BARREL_EXPORT_LINES: readonly string[] = [
    "export { Coerce } from \"./util/coerce.js\";",
    "export { Guards } from \"./util/guards.js\";",
    "export { Concurrency } from \"./util/concurrency.js\";",
    "export { Text } from \"./util/text.js\";",
    "export { Number, STORAGE_BYTES } from \"./util/number.js\";",
    "export { DateTime } from \"./util/datetime.js\";",
    "export { Path } from \"./util/path.js\";",
    "export { Encoding } from \"./util/encoding.js\";",
    "export { Errors } from \"./errors/index.js\";",
    "export { Kkv } from \"../model/kkv/kkv.js\";",
    "export type { KkvService } from \"../model/kkv/kkv.js\";",
    "export type { SessionKkvPort } from \"../model/session-kkv/session-kkv.js\";",
    "export { TokenFormat } from \"./tokenizer/token-format.js\";",
    "export { FrontMatter } from \"./util/front-matter.js\";",
    "export { assert, AssertionError } from \"./util/assert.js\";",
    "export { SimpleEventBus } from \"./events/simple-event-bus.js\";",
    "export { ChangeNotifier } from \"./util/change-notifier.js\";",
    "export type { EventSubscription } from \"../model/events/event-subscription.js\";",
    "export type { InFlightRequest } from \"./cancel/in-flight-request.js\";",
    "export { SerializationParseText } from \"./serialization/serialization-parse-text.js\";",
    "export { SerializationStringifyText } from \"./serialization/serialization-stringify-text.js\";",
    "export { AsyncMutex } from \"./util/concurrency.js\";",
    "export { TdbcBindings } from \"./tdbc/tdbc-bindings.js\";",
    "export { TdbcOpen, type ParsedTdbcUrl } from \"./tdbc/tdbc-open.js\";",
    "export { LazyRegistry } from \"./registry/lazy-registry.js\";",
    "export type { RegistryAccessor, RegistryRow } from \"./registry/registry.port.js\";",
    "export { ChunkCount } from \"./tokenizer/chunk-count.js\";",
    "export { OpenAiStyleMessageCount } from \"./tokenizer/open-ai-style-message-count.js\";",
    "export { IncrementalTokenCounter } from \"./tokenizer/incremental-token-counter.js\";",
    "export { SlidingTokenRate } from \"./tokenizer/sliding-token-rate.js\";",
    // 驱动系统整改：promptUsage 对驱动收窄成 TokenizerPromptUsage 后，驱动未装配兜底
    // 取本件（驱动不取服务登记表），桶面新增的这行转出按钉样纪律显式留痕。
    "export { TokenizerTextCount } from \"./tokenizer/tokenizer-text-count.js\";",
    "export { CHARACTERS_PER_TOKEN_RATIO } from \"./tokenizer/heuristic-token-count.js\";",
    "export { HeuristicTokenCounter } from \"./tokenizer/heuristic-token-counter.js\";",
    "export { EncodingRegistry, type EncodingHandle } from \"./tokenizer/encoding-registry.js\";",
    "export { TokenizerFamilyResolver } from \"./tokenizer/tokenizer-family-resolver.js\";",
    "export { HttpUtil } from \"./net/http-util.js\";",
    "export { DebugFetch } from \"./net/debug-fetch.js\";",
    "export { SseDispatch } from \"./net/sse-dispatch.js\";",
    "export { SseChunkEmitter, DEFAULT_TICK_MS } from \"./net/sse-chunk-emitter.js\";",
    "export { SseDataLine } from \"./net/sse-data-line.js\";",
    "export { SseLineBuffer } from \"./net/sse-line-buffer.js\";",
    "export { StreamWatchdog, STREAM_IDLE_TIMEOUT_MS } from \"./net/stream-watchdog.js\";",
    "export { ToolArguments } from \"./net/tool-arguments.js\";",
    "export { UpdateCheck, type FetchFn, type UpdateCheckData } from \"./update-check/update-check.js\";",
    "export { Result } from \"./errors/result.js\";",
    "export { Outcome, Completed, Failed, Cancelled, Replaced, type Interrupt } from \"./errors/outcome.js\";",
    "export { AppError, AppErrorOps } from \"./errors/app-error.js\";",
    "export { ErrorGuards } from \"./errors/error-guards.js\";",
    "export { ErrorCodes, type ErrorKey } from \"./errors/error-codes.js\";",
    "export { AbortError } from \"./errors/abort-error.js\";",
    "export { AbortScopeFactory } from \"./cancel/abort-scope-factory.js\";",
    "export { RequestAbort } from \"./cancel/request-abort.js\";",
    "export { LogFactory, LogFilePolicy } from \"./log/index.js\";",
    "export type { Logger, LogFileEntry, LogLevel, LogRecord } from \"./log/index.js\";",
    "export { createTranslator, type MessageCatalog, type MessageLike } from \"./i18n/index.js\";",
    "export { CORE_CATALOGS } from \"./i18n/index.js\";",
    "export { ErrorMessage } from \"./i18n/index.js\";",
    "export { WorkplaceEval } from \"./workplace/workplace-eval.js\";",
    "export { WorkplaceLabels } from \"./workplace/workplace-labels.js\";",
    "export { ZipBuild } from \"./zip/zip-build.js\";",
    "export { ZipParse } from \"./zip/zip-parse.js\";",
    "export { ZipCentralDir } from \"./zip/zip-central-dir.js\";",
    "export { ZipFilenameDecode } from \"./zip/zip-filename-decode.js\";",
    "export { ZIP_MAX_UNCOMPRESSED_BYTES, ZIP_MAX_ENTRY_COUNT, ZIP_MAX_ENTRY_PATH_LEN, DEFAULT_ZIP_LIMITS, type ZipLimits } from \"./zip/zip-limits.js\";",
];

function parseCommonBarrelAllowlist(source: string): Set<string> {
    const allow = new Set<string>();
    const exportLine = /^export\s+(?:type\s+)?\{([^}]*)\}\s*from/gm;
    let match: RegExpExecArray | null;
    while ((match = exportLine.exec(source)) !== null) {
        for (const piece of match[1].split(",")) {
            const name = piece.trim().replace(/^type\s+/, "").trim();
            if (name.length > 0) allow.add(name);
        }
    }
    return allow;
}

/**
 * 剥掉注释，只留「代码」。字符串字面量先处理再删注释（反过来的话 URL 里的 `//`
 * 会被当成行注释起点——shared-logic-x1.test.ts 的教训）；消费文件注释里提到
 * specifier 的散文（比如在讲本守卫自己的文件头）不误伤。
 */
function stripComments(source: string): string {
    let out = "";
    let i = 0;
    while (i < source.length) {
        const char = source[i];
        if (char === '"' || char === "'" || char === "`") {
            const quote = char;
            out += char;
            i++;
            while (i < source.length) {
                if (source[i] === "\\") {
                    out += source[i] + (source[i + 1] ?? "");
                    i += 2;
                    continue;
                }
                out += source[i];
                const isClosing = source[i] === quote;
                i++;
                if (isClosing) break;
            }
            continue;
        }
        if (char === "/" && source[i + 1] === "/") {
            while (i < source.length && source[i] !== "\n") i++;
            continue;
        }
        if (char === "/" && source[i + 1] === "*") {
            i += 2;
            while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
            i += 2;
            continue;
        }
        out += char;
        i++;
    }
    return out;
}

function collectFiles(base: string): string[] {
    if (!existsSync(base)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(base, { withFileTypes: true })) {
        const full = path.join(base, entry.name);
        if (entry.isDirectory()) out.push(...collectFiles(full));
        else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
}

/** apps/desktop 内 POSIX 相对路径（报错信息用，稳定排序靠调用方 sort）。 */
function relToDesktop(absolute: string): string {
    return path.relative(DESKTOP_ROOT, absolute).split(path.sep).join("/");
}

interface CommonImportViolation {
    /** 违规形态：具名清单外 / 整桶无具名可比对 / 深路径绕桶。 */
    form: "named" | "whole-barrel" | "deep-path";
    /** named 时为清单外符号名；其余形态为说明符。 */
    detail: string;
}

/**
 * 具名 import / 具名再导出（default+named 混合也认），捕获花括号组。
 * 工厂函数每次调用新建实例：g 正则的 lastIndex 有状态，跨文件复用会串位漏检。
 */
const namedFromBarrel = () =>
    /\b(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']@novel-master\/core\/common["']/g;
/** 整桶取用（无具名可比对，一律红）；工厂每次新建全局实例，按命中逐条上报。 */
const wholeBarrelForms = () => [
    /\bimport\s+(?:type\s+)?\*\s+as\s+[\w$]+\s*from\s*["']@novel-master\/core\/common["']/g,
    /\bexport\s+(?:type\s+)?\*\s+(?:as\s+[\w$]+\s*)?from\s*["']@novel-master\/core\/common["']/g,
];
/** 任意字符串字面量里的 core/common 深路径说明符（import/export/动态取用都抓）。 */
const deepSpecifier = () => /["'](@novel-master\/core\/common\/[^"']+)["']/g;

/** 单个具名片段归一：剥 inline `type ` 前缀与 ` as 别名` 后缀，留原始符号名比对。 */
function normalizeNamedPiece(piece: string): string {
    return piece.trim().replace(/^type\s+/, "").replace(/\s+as\s+[\w$]+$/, "").trim();
}

/**
 * 判定函数（夹具与存量扫描共用同一个）：给定一个文件的剥注释代码，返回对
 * core/common 的全部违规取用。
 */
function findCommonBarrelViolations(code: string, allow: Set<string>): CommonImportViolation[] {
    const violations: CommonImportViolation[] = [];
    let named: RegExpExecArray | null;
    const namedRegex = namedFromBarrel();
    while ((named = namedRegex.exec(code)) !== null) {
        for (const piece of named[1].split(",")) {
            const name = normalizeNamedPiece(piece);
            if (name.length > 0 && !allow.has(name)) {
                violations.push({ form: "named", detail: name });
            }
        }
    }
    for (const whole of wholeBarrelForms()) {
        for (const match of code.match(whole) ?? []) {
            violations.push({ form: "whole-barrel", detail: match.trim() });
        }
    }
    let deep: RegExpExecArray | null;
    const deepRegex = deepSpecifier();
    while ((deep = deepRegex.exec(code)) !== null) {
        const specifier = deep[1];
        if (!SANCTIONED_DEEP_KEYS.has(specifier)) {
            violations.push({ form: "deep-path", detail: specifier });
        }
    }
    return violations;
}

interface ScanFinding extends CommonImportViolation {
    file: string;
}

function scanAllFaces(allow: Set<string>): { findings: ScanFinding[]; filesScanned: number; namedImportSites: number } {
    const findings: ScanFinding[] = [];
    let filesScanned = 0;
    let namedImportSites = 0;
    for (const root of SCAN_ROOTS) {
        for (const file of collectFiles(root)) {
            filesScanned++;
            const code = stripComments(readFileSync(file, "utf8"));
            namedImportSites += code.match(namedFromBarrel())?.length ?? 0;
            for (const violation of findCommonBarrelViolations(code, allow)) {
                findings.push({ file: relToDesktop(file), ...violation });
            }
        }
    }
    return { findings, filesScanned, namedImportSites };
}

describe("G-B 桌面半件：core/common 具名取用限定留任清单", () => {
    const barrelSource = readFileSync(COMMON_BARREL, "utf8");
    const allowlist = parseCommonBarrelAllowlist(barrelSource);

    it('桶面钉样：桶 export 行全集与钉样一致（桶加/删/改一行即红，先改钉样再改桶）', () => {
        const lines = barrelSource.split('\n').map(l => l.trim()).filter(l => l.startsWith('export')).sort();
        assert.deepEqual(lines, [...PINNED_COMMON_BARREL_EXPORT_LINES].sort());
    });

    it("真源桶存在且允许集解析非空；留任/已撤符号钉样（防真源漂移让夹具恒真）", () => {
        assert.ok(existsSync(COMMON_BARREL), `真源桶不存在：${COMMON_BARREL}`);
        assert.ok(allowlist.size > 0, "桶 export 行解析出 0 个符号——解析逻辑或桶结构变了，先修解析再谈守卫");
        // 留任钉样：TokenFormat（spec §1.1 留任、夹具绿的对照符号）与取消三件之一
        // AbortScopeFactory 必须在允许集里。
        assert.ok(allowlist.has("TokenFormat"), "TokenFormat 不在允许集：spec §1.1 留任符号被撤桶，夹具绿的对照失真");
        assert.ok(allowlist.has("AbortScopeFactory"), "AbortScopeFactory 不在允许集：取消三件留任被破坏");
        // 已撤钉样：ComposerSendPolicy（spec §1.2 表 8 撤桶、G-B 反例样本符号）与
        // ChatLinkResolver（表 10 撤桶、A2 撤除行符号）不在桶里——「不许再回来」。
        assert.ok(!allowlist.has("ComposerSendPolicy"), "ComposerSendPolicy 回到了桶转出：G-B 反例样本失真");
        assert.ok(!allowlist.has("ChatLinkResolver"), "ChatLinkResolver 回到了桶转出：A2 撤除行没有收尾");
    });

    it("存量：src/main + shared + renderer 三面零违规（扫描覆盖非空防恒真）", () => {
        for (const root of SCAN_ROOTS) {
            assert.ok(existsSync(root), `扫描根不存在：${root}`);
        }
        const { findings, filesScanned, namedImportSites } = scanAllFaces(allowlist);
        assert.ok(filesScanned >= 3, `三面扫描只见到 ${filesScanned} 个文件——扫描根被动过，守卫面失真`);
        // 防恒真：三面确实存在 core/common 具名取用（Result/AppError/LogFactory 这类
        // 留任主力的消费不该归零；真归零时本钉样红，说明扫描面或工程结构变了）。
        assert.ok(namedImportSites > 0, `三面扫到 0 处 core/common 具名取用——扫描面失真（实扫 ${filesScanned} 文件）`);
        const report = findings.map((f) => `  ${f.file} -> [${f.form}] ${f.detail}`).join("\n");
        assert.strictEqual(
            findings.length,
            0,
            `core/common 清单外具名取用 ${findings.length} 处（允许集=${allowlist.size} 符号，动态取自桶 export 行）：\n${report}`,
        );
    });

    it("夹具有牙：已撤符号红、留任符号绿（红绿双向，过同一个判定函数）", () => {
        // 红：G-B 反例样本原样——ComposerSendPolicy 已撤桶，再 import 即红。
        const red = findCommonBarrelViolations(
            `import { ComposerSendPolicy } from "@novel-master/core/common";\n`,
            allowlist,
        );
        assert.deepStrictEqual(red, [{ form: "named", detail: "ComposerSendPolicy" }]);

        // 红混合：留任与已撤同句，只清单外那半个红。
        const mixed = findCommonBarrelViolations(
            `import { TokenFormat, ChatLinkResolver } from "@novel-master/core/common";\n`,
            allowlist,
        );
        assert.deepStrictEqual(mixed, [{ form: "named", detail: "ChatLinkResolver" }]);

        // 红：A2 撤除行同款具名再导出（shared/logic/chat.ts 形态）。
        const reExport = findCommonBarrelViolations(
            `export { ComposerSendPolicy, composerAtPath } from "@novel-master/core/common";\n`,
            allowlist,
        );
        assert.strictEqual(reExport.length, 2);
        assert.ok(reExport.every((v) => v.form === "named"));
        assert.deepStrictEqual(reExport.map((v) => v.detail).sort(), ["ComposerSendPolicy", "composerAtPath"]);

        // 红：整桶取用无具名可比对（import * / export *，含 type 形态），逐命中上报。
        const whole = findCommonBarrelViolations(
            [
                `import * as common from "@novel-master/core/common";`,
                `import type * as commonTypes from "@novel-master/core/common";`,
                `export * from "@novel-master/core/common";`,
                `export * as namespace from "@novel-master/core/common";`,
            ].join("\n"),
            allowlist,
        );
        assert.strictEqual(whole.length, 4);
        assert.ok(whole.every((v) => v.form === "whole-barrel"));
        const wholeDetail = whole.map((v) => v.detail).join("\n");
        assert.ok(wholeDetail.includes("import * as common"), `import * 形态漏抓：\n${wholeDetail}`);
        assert.ok(wholeDetail.includes("import type * as commonTypes"), `import type * 形态漏抓：\n${wholeDetail}`);
        assert.ok(wholeDetail.includes("export * from"), `export * 形态漏抓：\n${wholeDetail}`);
        assert.ok(wholeDetail.includes("export * as namespace"), `export * as 形态漏抓：\n${wholeDetail}`);

        // 红：深路径绕桶（清单外的桶内路径照样红——桶面只有一个公开入口）。
        const deep = findCommonBarrelViolations(
            `import { Result } from "@novel-master/core/common/errors/either.js";\n`,
            allowlist,
        );
        assert.deepStrictEqual(deep, [{ form: "deep-path", detail: "@novel-master/core/common/errors/either.js" }]);

        // 红：多行 import（真实代码常换行排版）。
        const multiline = findCommonBarrelViolations(
            [
                `import {`,
                `    ComposerSendPolicy,`,
                `    TokenFormat,`,
                `} from "@novel-master/core/common";`,
            ].join("\n"),
            allowlist,
        );
        assert.deepStrictEqual(multiline, [{ form: "named", detail: "ComposerSendPolicy" }]);

        // 绿：TokenFormat（spec §1.1 留任符号——本守卫夹具的「修正样本」）。
        assert.deepStrictEqual(
            findCommonBarrelViolations(`import { TokenFormat } from "@novel-master/core/common";\n`, allowlist),
            [],
        );

        // 绿：存量真实形态——值与 inline type 混排（ipc-result.ts / desktop-log-sink.ts 同款）。
        assert.deepStrictEqual(
            findCommonBarrelViolations(
                `import { type AppError } from "@novel-master/core/common";\nimport type { Outcome } from "@novel-master/core/common";\nimport { LogFactory, LogFilePolicy, type LogFileEntry } from "@novel-master/core/common";\n`,
                allowlist,
            ),
            [],
        );

        // 绿：留任符号的具名再导出（shared/logic/errors.ts 真实形态）。
        assert.deepStrictEqual(
            findCommonBarrelViolations(
                `export { AppError, Result } from "@novel-master/core/common";\n`,
                allowlist,
            ),
            [],
        );

        // 绿：留任符号 as 改名导入——比对的是桶内原始符号名，不是本地别名。
        assert.deepStrictEqual(
            findCommonBarrelViolations(
                `import { TokenFormat as TF, Result } from "@novel-master/core/common";\n`,
                allowlist,
            ),
            [],
        );

        // 绿：唯二放行的深键（桶头注释明文：i18n 两份生成文案目录走固定深键）。
        assert.deepStrictEqual(
            findCommonBarrelViolations(
                [
                    `import "@novel-master/core/common/i18n/catalog/chat";`,
                    `import chatCatalog from "@novel-master/core/common/i18n/catalog/settings";`,
                ].join("\n"),
                allowlist,
            ),
            [],
        );

        // 绿（不越界对照）：core/service|registry 直引不受本守卫管（负责人裁决④，
        // 应用 → 核心包服务是合规方向）。
        assert.deepStrictEqual(
            findCommonBarrelViolations(
                `import { CoreServices } from "@novel-master/core/registry";\nimport { ChatParts } from "@novel-master/core/service/chat";\n`,
                allowlist,
            ),
            [],
        );

        // 绿：注释里提到违规写法不误伤（shared-logic-x1 的教训——文件头散文含
        // specifier 时不能把注释当代码）。生产管道是「先剥注释再判定」，夹具走同一条：
        // 判定函数契约吃剥注释代码，这里先过 stripComments 再比对。
        assert.deepStrictEqual(
            findCommonBarrelViolations(
                stripComments(
                    [
                        `// 历史：这里曾经写过 import { ComposerSendPolicy } from "@novel-master/core/common"，`,
                        `// 已改道服务成员；本行注释不是 import。`,
                    ].join("\n"),
                ),
                allowlist,
            ),
            [],
        );
    });
});
