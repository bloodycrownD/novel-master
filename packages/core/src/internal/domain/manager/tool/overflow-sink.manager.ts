/**
 * 超预算工具输出落盘公共机制（overflow-sink）：curl / search / mcp 共用，
 * 外加 write 工具落盘后的两件配套动作（file_cache upsert + 目录规则补写）。
 *
 * 工具输出序列化超过 `TOOL_OUTPUT_MAX_BYTES`（50KB）时，把**截断前的
 * 全文**写入会话 workplace 下的 tmp 段（统一路径坐标系下的绝对路径
 * `/projects/{pid}/sessions/{sid}/workplace/tmp/`，参与回滚），工具结果
 * 只回 `{savedPath, message}`——模型可经 read 分页读取完整内容。
 * 会话根由 `ctx` 的 projectId/sessionId 拼出（与 allowedPaths 同源），
 * 子代理沿用父会话的装配上下文，落盘即落父会话 workplace。
 *
 * 设计口径（路径坐标系为会话 workplace/tmp 段）：
 * - 文件名 `{workplace}/tmp/{tool}-{yyyyMMdd}-{rand4}.{ext}`：`tool` 是
 *   调用方工具名，`yyyyMMdd` 取本地日期，`rand4` 是 4 位十六进制随机后缀；
 *   `ext` 按调用方传入的 content-type 映射 html / json / txt（缺省 txt）。
 * - 落盘成功后照 write 工具口径执行配套动作：upsert `file_cache`
 *   `full:{path}`（同会话内后续 read 命中免重读盘）+ 为 tmp 段补默认
 *   目录规则。两者是辅助步骤：文件已落盘，失败不阻断（吞错留 debug
 *   trace，返回路径仍有意义）。
 * - `vfs.write` 失败会让本函数抛错，由调用方决定降级（curl 回落字节
 *   截断、search 回落完整输出）——不在这里吞，吞了调用方无从感知。
 *
 * @module domain/manager/tool/overflow-sink.manager
 */

import type { SessionKkvService } from "@/api/common/session-kkv.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

/** 落盘用的 VFS 写窄切片。 */
type OverflowSinkVfs = Pick<VfsManager, "write">;
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { SetDirRuleInput, WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import { RuleSnapshotCodec } from "@/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import { ImportDirRulesCalculator } from "@/internal/domain/component/vfs/import-dir-rules-calculator.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Encoding } from "@/api/common/encoding.js";
import { Json } from "@/api/common/json.js";
import { Text } from "@/api/common/text.js";
import { Path } from "@/api/common/path.js";
import { assert } from "@/api/common/assert.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../component/tool/tool-output-limits.js";
import { LogFactory } from "@/api/common/log/logger.js";

const log = LogFactory.create("tool.overflow-sink");

/**
 * 目录规则读写切片（`WorkplacePort` 形状收窄到本模块需要的两个成员，就地
 * 结构化定义——repo 层不引 manager / api 服务形状）。实现宿主是
 * manager/workplace/workplace.manager.ts，装配点注入完整 manager 时结构兼容；
 * rootPath 是两个成员的首个参数（服务不再绑定根），随 ctx.workplaceRootPath 上传。
 */
interface WorkplaceRuleSink {
    /** 拉取根子树内全部目录规则行（一次取全量、内存求差集用）。 */
    listDirRules(rootPath: string): Promise<Result<WorkplaceDirRule[], AppError>>;
    /** 写入一条目录规则（缺省字段即默认启用）。 */
    setDirRule(rootPath: string, input: SetDirRuleInput): Promise<Result<void, AppError>>;
}

/**
 * sink 与写后配套动作读取的运行时上下文切片（`BuiltinToolContext` 的窄化，
 * 就地结构化定义——repo 层不引 manager）。装配点传入完整 ctx 时结构兼容。
 */
export interface OverflowSinkContext {
    readonly projectId: string;
    readonly sessionId: string;
    readonly vfs: OverflowSinkVfs;
    /** 可选：落盘 / write 成功后 upsert `file_cache` `full:{path}`。 */
    readonly sessionKkv?: Pick<SessionKkvService, "set">;
    /** 可选：为新建目录链补默认目录规则行（见 {@link WorkplaceRuleSink}）。 */
    readonly workplace?: WorkplaceRuleSink;
    /** 可选：与 {@link workplace} 成对注入的会话工作区根（listDirRules / setDirRule 的取数边界）。 */
    readonly workplaceRootPath?: string;
}

/** 落盘子目录段（会话 workplace 根下的相对段；绝对落点由 sink 内拼装）。 */
const OVERFLOW_SINK_DIR = "/tmp";

/** 非 JSON 落盘内容的折行宽度（字符）；50KB 一页约可读 150 行。 */
const OVERFLOW_SINK_LINE_WIDTH = 300;

/** `OverflowSink.sink` 入参。 */
export interface SinkOversizedInput {
    /** 调用方工具名（文件名前缀，如 "curl" / "search"）。 */
    readonly tool: string;
    /** 截断前的完整输出正文（不做截断；落盘时 JSON 加缩进、其余按行宽 300 折行）。 */
    readonly content: string;
    /** 输出内容的 content-type（用于扩展名映射；缺省按 txt）。 */
    readonly contentType: string;
}

/** `OverflowSink.sink` 返回值。 */
export interface OversizedSinkResult {
    /** 落盘绝对路径（如 `/projects/{pid}/sessions/{sid}/workplace/tmp/curl-20260906-1f2e.html`）。 */
    readonly savedPath: string;
    /** 给模型看的落盘说明（含 read 读取指引）。 */
    readonly message: string;
}

export const OverflowSink = {
    /**
   * 把超预算输出全文落盘到会话 workplace 的 tmp 段（`…/workplace/tmp/`），
   * 返回 `{savedPath, message}`。
   *
   * @throws `vfs.write` 失败时原样抛出（调用方降级）；落盘成功后的
   * `file_cache` upsert 与目录规则补齐失败只吞错不阻断。
   */
    sink: async (ctx: OverflowSinkContext, input: SinkOversizedInput): Promise<OversizedSinkResult> => {
        const randHex = Math.floor(Math.random() * 0x10000).toString(16);
        const rand4 = randHex.padStart(4, "0");
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const sinkRoot = Path.join(VfsRoots.sessionWorkplace(ctx.projectId, ctx.sessionId), OVERFLOW_SINK_DIR);
        // 根与 OVERFLOW_SINK_DIR 都是受控常量：join 失败属编程错误，走断言通道
        //（sink 的失败本就由调用方降级处理，不占业务错误码）。
        assert(sinkRoot.ok, "[invariant] overflow sink root join failed");
        // content-type → 扩展名（原 extensionForContentType 内联）：含 json → `json`，
        // 含 html → `html`，其余（text/plain、xml、缺省等）→ `txt`。
        const lowerType = input.contentType.toLowerCase();
        let extension: "html" | "json" | "txt";
        if (lowerType.includes("json")) {
            extension = "json";
        } else if (lowerType.includes("html")) {
            extension = "html";
        } else {
            extension = "txt";
        }
        const savedPathJoin = Path.join(sinkRoot.value, `${input.tool}-${now.getFullYear()}${month}${day}-${rand4}.${extension}`);
        // 工具名带路径段（如 `a/b`）按子目录拼入；含越权 `..` 段时拒绝落盘。
        assert(savedPathJoin.ok, `[invariant] overflow sink file name escapes sink dir: ${input.tool}`);
        const savedPath = savedPathJoin.value;
        // 落盘前整理成多行：read 按行分页、超长行尾部不可续读，单行文件只能读到前 50KB。
        const readable = Json.prettyJson(input.content, OVERFLOW_SINK_LINE_WIDTH) ?? Text.wrapLongLines(input.content, OVERFLOW_SINK_LINE_WIDTH);
        await ctx.vfs.write(savedPath, readable);
        // 配套动作失败不阻断（照 write 工具口径）：file_cache 是加速缓存，
        // 目录规则是辅助展示配置——文件已落盘，返回路径仍有效。
        try {
            await OverflowSink.upsertFileCacheAfterWrite(ctx, savedPath, readable);
        } catch (error) {
            log.debug(`file_cache upsert 失败（${savedPath}）`, { error });
        }
        await OverflowSink.ensureDirRulesForNewPath(ctx, sinkRoot.value);
        const contentBytes = Encoding.utf8ByteLength(input.content);
        return {
            savedPath,
            message: `输出超过 ${TOOL_OUTPUT_MAX_BYTES / 1024}KB 预算（original ${contentBytes} bytes），全文已自动保存到会话工作区，可用 read 分页读取。`,
        };
    },

    /**
   * 整文件 write 成功后写入 session `file_cache` 的 `full:{path}`。
   * 无 `sessionKkv` 时跳过（运行时未注入）。
   *
   * write 工具（vfs-tools）与 sink 落盘共用；方法体在本处是因为 file_cache
   * 行写入属 repo 载体动作，manager（工具层）→ repo（本模块）方向合法。
   */
    async upsertFileCacheAfterWrite(ctx: OverflowSinkContext, logicalPath: string, content: string): Promise<void> {
        if (ctx.sessionKkv == null) {
            return;
        }
        const key = RuleSnapshotCodec.fileCacheKey("full", logicalPath);
        const saved = await ctx.sessionKkv.set(ctx.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key, RuleSnapshotCodec.serializeFileCachePayload({ body: content, mtimeMs: Date.now() }));
        if (!saved.ok) {
            log.debug(`file_cache upsert 失败（${logicalPath}）`, { error: saved.error });
        }
    },

    /**
   * 新建路径后为其目录链（含自身目录，跳过树根 `/`）补默认目录规则行。
   *
   * WHY：无 `workplace_dir_rule` 行的目录在规则评估时被判 rule_off，
   * 而 write / mkdir 创建新目录的预期是默认启用规则。这里一次
   * `listDirRules` 拉全量后在内存求差集（B-2：替代逐层 getDirRule 的
   * N 次查询），仅对无行层级 `setDirRule({ dirPath })`（缺省字段
   * 即默认启用）；已有行——含显式 rule_off——不覆盖。
   *
   * 目录规则是辅助展示配置：任何失败只吞掉，不让 write / mkdir 失败，
   * 但 catch 里留一行 debug trace（失败路径 + 错误信息）便于排查。
   * 无 `workplace` 注入时跳过（旧测试 ctx / 未装配运行时）。
   *
   * write / mkdir 工具（vfs-tools）与 sink 落盘共用；求差 / 规范化内核与
   * 导入链路共享（ImportDirRulesCalculator.missingDirs），写入在本管理器按清单顺序
   * 逐层 `setDirRule`（缺省字段即默认启用）。
   */
    async ensureDirRulesForNewPath(ctx: OverflowSinkContext, dirPath: string): Promise<void> {
        if (ctx.workplace == null || ctx.workplaceRootPath == null || dirPath === "/") {
            return;
        }
        try {
            // 入参已是规范化绝对路径（write / mkdir 侧均经 Path.normalize）；规则行
            // 以树内绝对路径为键，目录链即绝对路径逐段下钻。
            const parts = dirPath.split("/").filter((p) => p !== "");
            const chain: string[] = [];
            let current = "";
            for (const part of parts) {
                current += `/${part}`;
                chain.push(current);
            }
            const listed = await ctx.workplace.listDirRules(ctx.workplaceRootPath);
            if (!listed.ok) {
                log.debug(`补目录规则失败（${dirPath}）`, { error: listed.error });
                return;
            }
            const existing = new Set(listed.value.map((rule) => rule.dirPath));
            const missing = ImportDirRulesCalculator.missingDirs(chain, existing);
            if (!missing.ok) {
                log.debug(`补目录规则失败（${dirPath}）`, { error: missing.error });
                return;
            }
            for (const ruleDirPath of missing.value) {
                const written = await ctx.workplace.setDirRule(ctx.workplaceRootPath, { dirPath: ruleDirPath });
                if (!written.ok) {
                    log.debug(`补目录规则失败（${dirPath}）`, { error: written.error });
                    return;
                }
            }
        } catch (error) {
            // 吞错但不无声：文件/目录已落盘，补规则失败不阻断主流程。
            log.debug(`补目录规则失败（${dirPath}）`, { error });
        }
    },
} as const;
