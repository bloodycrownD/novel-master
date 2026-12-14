/**
 * session kkv file_cache：命中则返回；否则按档位读 VFS 并回写。
 * assemble 常驻前缀与 prepare hydrate 共用，避免双份平行实现。
 *
 * 读取侧降级：cache miss 后先轻量探测 content
 * 大小（`vfs.findContentSize`，不读正文），超过单文件闸门的文件不进全文
 * 读取、不写 file_cache，直接返回占位内容——保证误导入巨型角色卡的存量
 * 用户重启后 workplace 前缀组装不会整读毒数据触发原生 OOM（崩溃循环）。
 *
 * 写回时序：`FileCache.fillFromVfs` 的
 * `deferBackfillWrite` 把「压缩 + 落库」移出组装关键路径。file_cache 是
 * 加速层，读侧要的正文已经拿到，后台写只是让下次组装变快；写失败静默，
 * 下次重新回填。
 */

import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { VfsContentSize } from "@/internal/domain/model/vfs/vfs-content-size.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { CHARACTER_CARD_BLOB_COMPRESSED_GATE_BYTES, CHARACTER_CARD_MAX_SINGLE_FILE_BYTES } from "@/api/model/vfs/character-card-limits.js";
import { RuleSnapshotCodec, type FileCachePayload, type WorkplaceDisplayStatus } from "../../component/rule-snapshot-codec/rule-snapshot-codec.js";

/**
 * cache 回填消费的 VFS 读窄切片（WorkplaceManager 依赖的 VfsPort 两成员；就地定义，
 * workplace 域不引 vfs 域——R3 账上无 manager:workplace → manager:vfs 边；
 * 完整 VfsPort 与受限包装实例都结构满足本切片）。
 */
export interface VfsReadSlice {
    findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>>;
    read(path: string): Promise<Result<VfsReadResult, AppError>>;
}

export type LoadOrFillFileCacheDeps = {
    readonly sessionId: string;
    readonly vfs: VfsReadSlice;
    readonly path: string;
    readonly status: WorkplaceDisplayStatus;
};

/** {@link FileCache.fillFromVfs} 的行为开关。 */
export interface FillFileCacheOptions {
    /**
   * `true` 时把「序列化 + 哈希 + 压缩 + 写回 file_cache」整段改成
   * fire-and-forget 后台任务（推迟一个宏任务，JS 线程争抢的说明见
   * {@link FileCache.fillFromVfs} 内 defer 分支注释）：读到的内容立刻返回给
   * 组装路径，写回不再挡在读者面前。
   *
   * 依据：写侧里 hash + deflate 是大头
   * （Hermes 上纯 JS deflate 更贵），而缓存只是加速层——读侧要的正文
   * 已经在手里了。
   *
   * 缺省 `false`（同步写回）：hydrate 等需要「返回即已落库」的调用方
   * 保持原语义。
   */
    readonly deferBackfillWrite?: boolean;
}

/**
 * 在途后台回填集合（fire-and-forget 的可观测把手）。
 *
 * 只服务两件事：测试断言「缓存最终被回填」，以及给未来需要确定性的调用
 * 方一个落定闸门。生产组装路径不 await 它。
 */
const pendingBackfills = new Set<Promise<void>>();

/**
 * 本模块私有的回填结果。
 *
 * ⚠️ `degraded` **不得**加宽共享的 `FileCachePayload`：后者在 `rule-snapshot-codec.ts`
 * 里被组装与序列化/解析共用，一旦加进去 `degraded` 就会进入
 * `RuleSnapshotCodec.serializeFileCachePayload` 的写入面、留下持久类型污染。它只在
 * {@link FileCache.fillFromVfs} 内部用于判降级；**返回给调用方的仍是
 * `FileCachePayload`**（不外泄 `degraded`）。
 */
type FillResult = {
    readonly payload: FileCachePayload;
    /** true = 该 payload 来自降级兜底（`(missing)` / 探测失败），**不得**写入 file_cache。 */
    readonly degraded?: boolean;
};

/**
 * 轻量探测文件大小（不读正文）。
 *
 * - `placeholder != null`：超限占位（连同探测带回的真实 `mtimeMs`），调用方直接返回
 * - `placeholder == null`：未超限，`mtimeMs` 是可直接采用的真实值（探测不可用时为 `undefined`）
 */
type FileMetaProbe = {
    readonly placeholder: FileCachePayload | null;
    readonly mtimeMs: number | undefined;
};

/** file_cache 写回（延迟 / 立即两分支共用）：sessionKkv 按 RuleSnapshotCodec 序列化写入（会话 KKV 经登记表内部行现取）。 */
const writeFileCache = (deps: LoadOrFillFileCacheDeps, key: string, payload: FileCachePayload): Promise<void> => CoreContainer.get("sessionKkv").set(deps.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key, RuleSnapshotCodec.serializeFileCachePayload(payload));

export const FileCache = {
    /**
   * filename 不读盘；缺失用 `(missing)` 占位。
   *
   * ⚠️ 占位 payload **不写 file_cache**（降级来源一律不落库，见 {@link FillResult.degraded}）：
   * `file_cache` 命中无条件返回、**无 mtime 校验**，改写它的只有改规则
   * （`refreshRuleSnapshot`）/ 手动压缩 / 置位 / 回滚与截尾（`truncateTailInTransaction`
   * 清 `SESSION_KKV_COMPOSER_STATUS_DOMAINS`，含本域）/ 会话删除（自动压缩不清，
   * 见 run-compaction 头注释）⇒ 一次偶发读失败就会
   * 让该 path 在本会话余下所有轮次都渲染成 `(missing)`，且再也不会自愈。
   * 这与同域「超大文件占位符不写 cache」的既有决策自相矛盾。
   *
   * filename 档会做一次轻量 meta 探测（`vfs.findContentSize`，不读正文）拿真实
   * `mtimeMs`，避免组装时把 `1970-01-01` 假时间戳写进常驻提示词。
   */
    // nm-style: keep-public — 「cache 命中即返回、miss 回填」是 file_cache 域的读策略契约：生产入口在 chat 域 attachment-hydrator（跨域唯一读入口，assemble 路径走 fillFromVfs 是另一条「已自行查过 cache」的管线）；内联会把本域读策略搬进 chat 域调用点，14 处测试也以它为入口验证命中/回填/降级语义。
    async loadOrFill(deps: LoadOrFillFileCacheDeps): Promise<FileCachePayload> {
        // 对象装配拍板②：会话 KKV 是登记表内部行，deps 里的服务参数改经 CoreContainer
        // 取值属性取当代实例；sessionId / vfs / path / status 仍是数据参数。
        const sessionKkv = CoreContainer.get("sessionKkv");
        const key = RuleSnapshotCodec.fileCacheKey(deps.status, deps.path);
        const raw = await sessionKkv.get(deps.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key);
        if (raw != null) {
            const parsed = RuleSnapshotCodec.parseFileCachePayload(raw);
            if (parsed.ok) {
                return parsed.value;
            }
        }
        return FileCache.fillFromVfs(deps);
    },

    /**
   * 等待当前所有后台回填落定。
   *
   * @remarks 仅测试与显式需要确定性的调用方使用；循环取快照是因为回填
   * 落定前的清理回调才把条目移出集合，单次 `Promise.all` 会漏掉尾批。
   */
    // nm-style: keep-public — 模块级共享状态 pendingBackfills 的唯一落定闸门：后台回填是 fire-and-forget（生产组装路径不 await），测试断言「缓存最终被回填」必须经它确定性等待；删掉它测试只能轮询/sleep，削弱确定性。
    async settlePendingBackfills(): Promise<void> {
        while (pendingBackfills.size > 0) {
            await Promise.all([...pendingBackfills]);
        }
    },

    /**
   * 缓存 miss 后的回填半段（loadOrFill 与 assemble 批量预取共用）：
   * 超限探测 → VFS 读取 → 写回 file_cache。
   *
   * @param options `deferBackfillWrite: true` 时写回后台化（见
   *   {@link FillFileCacheOptions}）；返回值始终是读到的内容，与写回无关。
   */
    async fillFromVfs(deps: LoadOrFillFileCacheDeps, options?: FillFileCacheOptions): Promise<FileCachePayload> {
        const key = RuleSnapshotCodec.fileCacheKey(deps.status, deps.path);

        // 轻量 meta 探测提到 status 判断之外：filename 档也需要它拿真实 mtimeMs
        // （否则组装时渲染出 1970 假时间戳）。探测失败 / null 一律保守放行原路径。
        let probe: FileMetaProbe = { placeholder: null, mtimeMs: undefined };
        const size = await deps.vfs.findContentSize(deps.path);
        if (size.ok && size.value != null) {
            // 压缩侧长度按 4× 折算为明文字符数的估计值（标注「约」）
            const limit = size.value.kind === "inlineChars" ? CHARACTER_CARD_MAX_SINGLE_FILE_BYTES : CHARACTER_CARD_BLOB_COMPRESSED_GATE_BYTES;
            const chars = size.value.kind === "inlineChars" ? size.value.size : size.value.size * 4;
            probe = { placeholder: size.value.size > limit ? { body: `（文件过大，已跳过，约 ${chars} 字符）`, mtimeMs: size.value.mtimeMs } : null, mtimeMs: size.value.mtimeMs };
        }

        // ⚠️ 超限占位分支**只对非 filename 档生效**（既有语义不变）：filename 档渲染的是
        // 文件名本身、payload.body 恒为空串，占位正文对它没有意义。
        if (deps.status !== "filename" && probe.placeholder != null) {
            // 超大文件降级：不读全文、不写 file_cache（避免把占位符粘进缓存）；
            // 每次组装重新轻量探测，代价只是一条长度 SQL；mtime 用探测带回的
            // 真实值，避免占位块渲染出 1970 假时间戳随提示词送给模型
            return probe.placeholder;
        }

        // filename 档不读正文，但仍用探测带回的真实 mtime（探测不可用时退回 0）；
        // 读失败按 `(missing)` 降级，且不落 cache（见 degraded 注释）。
        let filled: FillResult;
        if (deps.status === "filename") {
            filled = { payload: { body: "", mtimeMs: probe.mtimeMs ?? 0 } };
        } else {
            const result = await deps.vfs.read(deps.path);
            if (result.ok) {
                filled = { payload: { body: result.value.content, mtimeMs: result.value.mtimeMs } };
            } else {
                filled = { payload: { body: "(missing)", mtimeMs: 0 }, degraded: true };
            }
        }
        // 降级来源不落 cache（判据用显式标记，**不是**正文匹配——`(missing)`
        // 三个字可能真出现在文件正文里）。
        if (filled.degraded === true) {
            return filled.payload;
        }
        if (options?.deferBackfillWrite === true) {
            // 后台回填：rejection 静默吞掉，不留 unhandled；file_cache 是纯加速层，
            // 写失败（连接关、域被并发清掉、blob 表写不进去）的正确后果就是「下次
            // 组装重新回填」，不该把错误冒泡到宿主。
            // 为什么推迟到宏任务（setTimeout(0)）而不是直接 `void write()`：
            // `fflate` 的 `zlibSync` 是**同步 CPU** 工作，fire-and-forget 只是不 await
            // 它，它照样占着同一条 JS 线程。冷态下 assemble 的 for 循环还在逐个
            // `await vfs.read`，压缩插在中间会把后面的读全拖慢——实测（3 文件 6M 字符
            // / Node 22，同一台机器）直接 `void write()` 是 375ms，推迟到宏任务后
            // 128ms，逼近纯读的 108ms。推迟一个宏任务让本轮读链先跑完，正文先交到
            // 读者手里，压缩随后在后台把缓存填上。
            const settled = new Promise<void>((resolve) => {
                setTimeout(() => void writeFileCache(deps, key, filled.payload).then(resolve, resolve), 0);
            });
            pendingBackfills.add(settled);
            void settled.then(() => {
                pendingBackfills.delete(settled);
            });
        } else {
            await writeFileCache(deps, key, filled.payload);
        }
        return filled.payload;
    },
} as const;
