/**
 * ZIP 归档校验深度契约（R3 `VfsIoPort.exportZipArchive` / `importZipArchive`
 * 的 `assertDepth` 参数类型）。两端选择不同深度是**既定行为**，不是漂移：
 * - `"magic"`：只认前 4 字节（desktop 的挑选/导出/导入路径用）；
 * - `"complete"`：魔数 + 尾部回扫 EOCD（mobile 的挑选/导出/导入路径用）。
 * 断言本体住 `internal/domain/component/vfs/vfs-zip-archive-checker.ts`。
 *
 * @module api/model/vfs/zip-archive
 */

/** 校验深度：`"magic"` 只验魔数，`"complete"` 额外要求 EOCD 存在。 */
export type ZipArchiveCheckDepth = "magic" | "complete";
