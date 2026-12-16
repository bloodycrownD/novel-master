/**
 * VFS 导入分片的共享常量与切片工具。
 *
 * @module domain/component/vfs/vfs-import-chunk-calculator
 */

/**
 * 导入分片提交时**每条短事务**最多写入的文件数（硬上限）。
 *
 * 量级理由：**事务持有时间上界**。移动端历史上因大事务触发过 SQLite 写磁盘
 * 临时表的 `disk I/O error`（换 op-sqlite + `SQLITE_TEMP_STORE=2` 只治了症状）。
 * 与 `SqliteMessageRepository.BATCH_PARAM_BUILD_CHUNK = 200` 取同一量级。
 *
 * ⚠️ 刻意**不**挂 `SQLITE_MAX_VARIABLE_NUMBER`：导入分片路径不使用变量列表，
 * 「≤999 变量上限」这条约束对本处分片不成立。
 */
export const ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK = 200;

/**
 * 每片写库时间预算（毫秒）：片是事务内一次性写入的同步块，超过预算主线程就被占住。
 * 真机实测单文件写库 37～100ms（电脑上不到 1ms），静态成本模型估不出来，
 * 所以按**上一片的实测耗时**决定下一片大小，只在 200 上限内伸缩。
 */
const IMPORT_SHARD_WRITE_BUDGET_MS = 50;

/** 首片大小：没有任何实测时的保守起点。 */
const IMPORT_SHARD_INITIAL_SIZE = 8;

export const VfsImportChunkCalculator = {
    /**
     * 把数组切成若干片（返回生成器）：首片 `IMPORT_SHARD_INITIAL_SIZE` 个，之后每片
     * 大小由调用方通过 `next(elapsedMs)` 回报的上一片实测耗时决定——明显低于预算就
     * 翻倍（到 `size` 封顶），超过预算就减半（最少 1 个），其余保持。不用等比换算：
     * 片耗时里含事务本身的固定开销，按比例缩会掉进「越小越超预算」的死循环。
     * 片数取决于机器快慢；给定输入与耗时可复现。
     *
     * 调用形态：`const gen = chunkAdaptive(items, 200); let step = gen.next();`
     * 之后每写完一片 `step = gen.next(elapsedMs)`，直到 `done`。
     *
     * 传 `fixedSize` 则不看耗时、每片恒为该值（测试需要确定片数/事务数时用）。
     *
     * 空数组直接 done——调用方据此跳过整个分片循环（只跑段 B0）。
     */
    *chunkAdaptive<T>(items: ReadonlyArray<T>, size: number, fixedSize?: number): Generator<ReadonlyArray<T>, void, number> {
        let start = 0;
        let current = fixedSize != null ? Math.max(1, fixedSize) : Math.max(1, Math.min(size, IMPORT_SHARD_INITIAL_SIZE));
        while (start < items.length) {
            const end = Math.min(items.length, start + current);
            const elapsed = yield items.slice(start, end);
            start = end;
            if (fixedSize != null) continue;
            const measured = typeof elapsed === "number" && elapsed > 0 ? elapsed : 0;
            if (measured === 0 || measured * 2 <= IMPORT_SHARD_WRITE_BUDGET_MS) {
                current = Math.min(size, current * 2);
            } else if (measured > IMPORT_SHARD_WRITE_BUDGET_MS) {
                current = Math.max(1, Math.floor(current / 2));
            }
        }
    },
} as const;
