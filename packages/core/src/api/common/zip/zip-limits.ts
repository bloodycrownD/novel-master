/**
 * ZIP 体积 / 条数闸的常量与口径（CS-09）。
 *
 * @module api/common/zip/zip-limits
 */

/** 单个 ZIP 解压后总字节上限。 */
export const ZIP_MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;

/** 单个 ZIP 条目数上限。 */
export const ZIP_MAX_ENTRY_COUNT = 5_000;

/** 单条 ZIP 条目路径长度上限。 */
export const ZIP_MAX_ENTRY_PATH_LEN = 512;

/** 解析期闸门口径（可选参数，缺省取上面三个常量）。 */
export interface ZipLimits {
    readonly maxUncompressedBytes: number;
    readonly maxEntryCount: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
    maxUncompressedBytes: ZIP_MAX_UNCOMPRESSED_BYTES,
    maxEntryCount: ZIP_MAX_ENTRY_COUNT,
};
