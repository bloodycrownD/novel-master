/**
 * VFS 导入分片的共享常量与切片工具。
 *
 * @module domain/vfs/logic/vfs-import-chunk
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
 * 每片写库时间预算（毫秒）：预估片内写库耗时超过它就在 200 上限内**提前**切片。
 * 预算只用于提前切片——上限恒生效，预估只依赖输入字节分布（不含实测），
 * 片数对给定输入是确定的。
 */
const IMPORT_SHARD_WRITE_BUDGET_MS = 50;

/** 成本模型：单文件固定成本（entry + revision 两行 INSERT + 父链查询）。 */
const ESTIMATED_MS_PER_FILE = 0.1;
/** 成本模型：每 KiB 内容的增量成本（blob 哈希 + INSERT 随字节数增长）。 */
const ESTIMATED_MS_PER_KIB = 0.1;

export const VfsImportChunk = {
    /**
   * 把数组切成若干片（返回生成器，零额外数组）：每片至多 `size` 个；提供
   * `estimateMs` 时按预算提前切片——加入下一项会超预算且当前片非空即切。
   *
   * 空数组产出 0 片——调用方据此跳过整个分片循环（只跑段 B0）。
   */
    *chunkArray<T>(items: ReadonlyArray<T>, size: number, estimateMs?: (item: T) => number): Generator<ReadonlyArray<T>> {
        let start = 0;
        let elapsed = 0;
        for (let i = 0; i < items.length; i++) {
            const cost = estimateMs == null ? 0 : estimateMs(items[i]!);
            if (i > start && (i - start >= size || elapsed + cost > IMPORT_SHARD_WRITE_BUDGET_MS)) {
                yield items.slice(start, i);
                start = i;
                elapsed = 0;
            }
            elapsed += cost;
        }
        if (start < items.length) {
            yield items.slice(start);
        }
    },

    /**
   * 片内写一条文件的耗时预估（预算切片的成本模型）。方向刻意保守（高估）：
   * 宁可把片切得更碎，也不让预估漏掉会长时间持锁的大文件。
   */
    estimateWriteMs(content: string): number {
        return ESTIMATED_MS_PER_FILE + (Math.max(content.length, 1) / 1024) * ESTIMATED_MS_PER_KIB;
    },
} as const;
