/**
 * 常驻工作区执行引擎：每轮按当前条目规则直接评估 + 文件缓存拼装前缀。
 *
 * @module domain/manager/workplace/assemble-workplace-display
 */

import { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { WorkplaceDisplayStatus } from "@/api/model/workplace/workplace.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { Path } from "@/api/common/util/path.js";
import { FileCache } from "@/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import { FileCacheCodec } from "@/internal/domain/component/session-kkv/file-cache-codec.js";
import { WorkplaceDisplay } from "@/internal/domain/component/workplace/workplace-file-block-formatter.js";
import type { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import type { VfsReadSlice } from "@/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import type { VfsPathPrefixes } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { Outcome, Completed, Failed, Cancelled } from "@/api/common/errors/outcome.js";

/** {@link assembleWorkplaceDisplay} 依赖。 */
// nm-style: keep-public — public/workplace.ts 门面再导出，导出函数签名类型；脚本不统计签名内类型引用。
export interface AssembleWorkplaceDisplayDeps {
    readonly workplace: Pick<WorkplaceManager, "evaluateRuleView">;
    /** 规则评估的会话工作区根。 */
    readonly workplaceRootPath: string;
    /** file_cache 回填的 VFS 读口（VfsReadSlice 窄切片；agent 链与组装链都传行实例）。 */
    readonly vfs: VfsReadSlice;
    /** agent 链传会话可见前缀，回填读取先过 VfsPathScopePolicy；不传不限制。 */
    readonly allowedPaths?: VfsPathPrefixes;
    /** Agent layout；`workplace` 未开则短路返回空且不写 kkv。 */
    readonly layout: Pick<AgentPromptLayout, "workplace">;
}

/** {@link assembleWorkplaceDisplay} 返回值。 */
// nm-style: keep-public — public/workplace.ts 门面再导出，导出函数签名类型；脚本不统计签名内类型引用。
export interface AssembleWorkplaceDisplayResult {
    /** 常驻前缀展示文本（给模型看的 workplace 块）。 */
    readonly workplaceDisplay: string;
    /**
     * 结构化文件清单（提示词预览的 workplace 二级卡数据源）：
     * 逐文件 `path` + 展示档 + **块内正文**（`N|行` 行号格式，与
     * `renderFileBlock` 标签内同口径）——预览侧不再从展示串反解。
     * 无 workplace 块或评估无可见文件时为 `[]`。
     */
    readonly files: readonly WorkplaceAssembledFile[];
    /**
     * S0（attach 去重 seen 初值）：**仅 `status === "full"`** 的规则可见 path，
     * 已规范化为 seen key。无 workplace 块或评估无可见文件时为 `[]`。
     *
     * 有意只收 `full` 档：`header` / `filename` 档并未加载全量正文，
     * 拿它们去吞 attach 会造成「文件其实没进上下文、附件却被判已引用」。故只有
     * 真正全文注入的条目才允许抑制后续 attach 的全文。
     */
    readonly prefixPaths: string[];
    /**
     * 规则视图**全部**可见 path（`full` / `header` / `filename`，规范化 seen key）。
     * 无 workplace 块或评估无可见文件时为 `[]`。
     *
     * 喂 `prepareUserMessagesForPrompt` 的 `workplaceSeenPaths`：判定「本次历史里的
     * workplace 附件是否该省略」时，工作区前缀确实已经展示过这些路径（无论哪一档），
     * 所以这一侧保持全量语义，与 attach 侧的收窄互补而非二选一。
     */
    readonly visiblePaths: string[];
    /**
     * 本次组装内容的**廉价指纹**（`path|status|mtimeMs|bodyLength` 列表 join）：
     * 组装是最贵的读链，
     * 但「同样这批文件、同样 mtime、同样正文体量」的组装产物必然逐字节相同——
     * 下游（chip 估算读数的记忆缓存）用这个指纹免掉对产物串本身的哈希/序列化。
     *
     * 指纹只覆盖文件身份、mtime 与正文字符数，**不哈希正文**：mtime 前进必变，
     * `bodyLength` 段再加一道——树复制（vfs-tree-copy）保留源 mtime、写侧只有
     * 毫秒精度，「mtime 同、正文异」的路径确实存在，长度不同的
     * 改写在指纹上照样可辨。长度与 mtime 双双相同的同长改写仍在覆盖外（下一
     * 次 mtime 前进或消息事件自愈，与消息尾戳同款取舍）。
     */
    readonly fingerprint: string;
}

/** 组装产出的单文件结构（预览侧 workplace 二级卡数据源）。 */
interface WorkplaceAssembledFile {
    /** VFS 逻辑路径。 */
    readonly path: string;
    /** 展示档（`full` / `header` / `filename`）。 */
    readonly display: WorkplaceDisplayStatus;
    /** 块内正文（`N|行` 行号格式；header 档为 front-matter 行）。 */
    readonly body: string;
}

/** 评估结果里参与组装的文件条目。 */
interface WorkplaceDisplayEntry {
    readonly path: string;
    readonly status: WorkplaceDisplayStatus;
}

/** {@link assembleWorkplaceDisplay} 可选参数（长任务按停读函数经 `isStopped` 注入）。 */
// nm-style: keep-public — public/workplace.ts 门面再导出，导出函数签名类型；脚本不统计签名内类型引用。
export interface AssembleWorkplaceDisplayOptions {
    /** 上游是否已按停；已按停时在入口与文件边界交还取消。 */
    readonly isStopped?: () => boolean;
    /**
     * file_cache 的 KKV 归属 session id；缺省用 `sessionId` 参数。
     *
     * 子 agent 场景传子 session 自身 id（缓存隔离）：规则评估按父工作区
     * 进行，而文件缓存写进子 session 自己的 KKV。
     */
    readonly kkvSessionId?: string;
}

/** 常驻工作区前缀组装集合（拼装展示文本 + S0/全量 path 集合 + 指纹）。 */
export const WorkplaceDisplayAssembler = {
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    get fileCacheRepository() { return CoreContainer.get("fileCacheRepository"); },
    /**
     * 拼装常驻工作区前缀文本（替代进程内 capture），并收集前缀 path 集合 S0。
     *
     * 1. 无 workplace 块 → 返回空结果，不触 kkv
     * 2. 每轮按当前条目规则直接评估（无会话级规则副本）；无可见文件 → 返回空结果
     * 3. 按 path/status 读 `file_cache`（kkvSessionId）；miss → VFS（单树读）→ 内容直接
     *    用于组装，压缩+落库后台 fire-and-forget（不挡读者，见 load-or-fill-file-cache）
     * 4. `renderFileBlock` + `joinFileBlocks`；返回前包 `<system-load name="workplace">`；
     *    `visiblePaths` = 全部可见 path（规范化，全量语义）；
     *    `prefixPaths` = 其中 `status === "full"` 的子集（attach 去重 S0 入集口径）
     * 5. `isStopped` 读真 → `cancelled`；`Path.normalize` 失败 → `failed`。
     *
     * @param sessionId - file_cache 的 KKV 归属 session id（缺省路由目标）
     */
    async assemble(sessionId: string, deps: AssembleWorkplaceDisplayDeps, options?: AssembleWorkplaceDisplayOptions): Promise<Outcome<AssembleWorkplaceDisplayResult>> {
        // nm-style: keep-branch — 未启用常驻工作区时返回空结果，主体保持平铺（同 agent-definition-preprocess 的预处理防御）。
        if (deps.layout.workplace !== true) {
            return new Completed({ workplaceDisplay: "", files: [], prefixPaths: [], visiblePaths: [], fingerprint: "" });
        }

        const kkvSessionId = options?.kkvSessionId ?? sessionId;
        // 规则只存在条目上：每轮直接评估，和首次加载走同一条路。
        const evaluated = await deps.workplace.evaluateRuleView(deps.workplaceRootPath);
        if (!evaluated.ok) {
            return new Failed(evaluated.error);
        }
        const entries: WorkplaceDisplayEntry[] = [];
        for (const row of evaluated.value.rows) {
            if (row.kind !== "file") {
                continue;
            }
            const display = evaluated.value.displayByPath.get(row.path) ?? row.displayState;
            if (display === "hidden") {
                continue;
            }
            entries.push({ path: row.path, status: display });
        }
        if (entries.length === 0) {
            return new Completed({ workplaceDisplay: "", files: [], prefixPaths: [], visiblePaths: [], fingerprint: "" });
        }
        const stopped = options?.isStopped?.() ? new Cancelled("user-stop") : null;
        if (stopped != null) {
            return stopped;
        }

        // 对象装配拍板②：file_cache 域的读经它的仓储行（fileCacheRepository）取值属性取
        // 当代实例；workplace / vfs 是调用方按根/按轮现造的实例，仍是数据参数。
        const fileCache = this.fileCacheRepository;
        // 批量预取 file_cache：两条 IN 查询（entries + blobs）替代每文件两跳串行 SQL。
        const cacheKeys = entries.map((entry) => FileCacheCodec.fileCacheKey(entry.status, entry.path));
        const prefetchedResult = await fileCache.getByKeys(kkvSessionId, cacheKeys);
        if (!prefetchedResult.ok) {
            return new Failed(prefetchedResult.error);
        }
        const prefetched = prefetchedResult.value;

        const prefixPaths: string[] = [];
        const visiblePaths: string[] = [];
        const blocks: string[] = [];
        const files: WorkplaceAssembledFile[] = [];
        const fingerprintParts: string[] = [];
        for (const entry of entries) {
            // 按文件粒度的中止观察点：上游已按停就在文件边界交还取消。
            const stopped = options?.isStopped?.() ? new Cancelled("user-stop") : null;
            if (stopped != null) {
                return stopped;
            }
            const resolved = Path.normalize(entry.path);
            if (!resolved.ok) {
                return new Failed(resolved.error);
            }
            const normalized = resolved.value;
            // 全量可见集（workplace 省略判定用）。
            visiblePaths.push(normalized);
            // S0 入集（attach 去重用）：只有 full 档真正把全文注入了提示词。
            if (entry.status === "full") {
                prefixPaths.push(normalized);
            }
            const raw = prefetched.get(FileCacheCodec.fileCacheKey(entry.status, entry.path));
            const cached = raw != null ? FileCacheCodec.parseFileCachePayload(raw) : null;
            // 冷 miss 后先服务于读者：正文已读到即用于组装，压缩+落库交给
            // 后台 fire-and-forget（推迟一个宏任务，不跟同轮读链抢 JS 线程）。
            // file_cache 只是加速层，丢了下次再回填。
            const fillDeps = { sessionId: kkvSessionId, vfs: deps.vfs, allowedPaths: deps.allowedPaths, path: entry.path, status: entry.status };
            const payload = cached?.ok === true ? cached.value : await FileCache.fillFromVfs(fillDeps, { deferBackfillWrite: true });
            const fileBody = WorkplaceDisplay.renderFileBlockBody({ logicalPath: entry.path, display: entry.status, content: payload.body });
            blocks.push(WorkplaceDisplay.renderFileBlock({ logicalPath: entry.path, mtimeMs: payload.mtimeMs, display: entry.status, content: payload.body }));
            // 结构化清单（预览侧 workplace 二级卡数据源）：块内正文与展示串同口径。
            files.push({ path: entry.path, display: entry.status, body: fileBody });
            fingerprintParts.push(`${entry.path}|${entry.status}|${payload.mtimeMs}|${payload.body.length}`);
        }
        const workplaceBody = WorkplaceDisplay.joinFileBlocks(blocks);
        return new Completed({
            // 常驻前缀唯一包裹出口：非空 display 外包一层 `<system-load name="workplace">`（空串不包）。
            workplaceDisplay: workplaceBody === "" ? "" : `<system-load name="workplace">\n${workplaceBody}\n</system-load>`,
            files,
            prefixPaths,
            visiblePaths,
            fingerprint: fingerprintParts.join(";"),
        });
    },
} as const;
