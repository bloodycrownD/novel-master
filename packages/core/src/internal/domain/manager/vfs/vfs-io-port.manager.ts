/**
 * VFS 导入导出统一能力契约：按 format 分支的 import/export + 批量 ingest/export 协议
 * + R3 的 zip 归档两成员（管理器层的原子能力接口）。
 *
 * 自原 `internal/domain/model/vfs/vfs-io-service.ts` 逐字搬入：实现方是 manager/vfs
 * 的三个协作管理器（VfsZipIoManager / VfsBatchIoManager / CharacterCardImportManager，
 * 经 `Pick<VfsIoPort,…>` 切片实现各自成员），服务侧 `api/service/vfs/impl/vfs-io.service`
 * 的 DefaultVfsIoService 是对它们的分支门面（服务 = 管理器的薄封装编排）；对外的
 * 稳定端口 `api/service/vfs/port/vfs-io.port.ts` 自本文件整面转出，既有导入路径不变。
 * 纯数据（请求 / 计划 / 报告）住 `api/model/vfs/vfs-io-data.ts`。
 *
 * @module domain/manager/vfs/vfs-io-port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
import type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";
import type { BatchApplyOptions, BatchApplyReport, BatchExportPlan, BatchIngestPlan, BatchIngestRawEntry } from "@/api/model/vfs/vfs-io-data.js";
import type { VfsExportRequest, VfsExportZipOfPathsRequest, VfsImportOutcome, VfsImportRequest } from "@/api/model/vfs/vfs-io-data.js";

/** session 通道批量 apply 参数对象（>4 参收口，{@link VfsIoPort.applyBatchIngestWithWriter}）。 */
export type BatchApplyWithWriterParams = {
    /**
   * ⚠️ 会话通道必传：导入成功后清空该会话的提示词缓存（`rule_snapshot` +
   * `file_cache`）。scope 维度删除后以 sessionId 承载，
   * 按 targetDir 路径前缀判 session。
   */
    readonly sessionId?: string;
    readonly targetDir: string;
    readonly plan: BatchIngestPlan;
    readonly options: BatchApplyOptions;
    readonly writer: BatchIngestWriter;
};

/**
 * 逐文件写入执行器（session + user-vfs-turn 通道）。
 * 每成功一项即落库/进 pending；失败不整批回滚。
 * 错误通道迁移七期：已知失败沿 `Result.err` 回传，由 applyBatchIngestWithWriter
 * 聚合进 Report.failed（Result 契约之外的未知异常仍按 catch 落表）。
 */
export interface BatchIngestWriter {
    mkdir(logicalPath: string): Promise<Result<void, AppError>>;
    writeFile(logicalPath: string, content: string): Promise<Result<void, AppError>>;
}

/**
 * VFS 导入导出统一能力接口。
 *
 * import/export 按 format 分支；plan / apply / writer / batch export 四个批量成员
 * 由 VfsBatchIoManager 切片实现（签名不变），桌面端批量导入、单文件另存、拖拽导出
 * staging 三条链路继续使用。
 *
 * 确认协议：zip / 角色卡首次调用（`overwriteConfirmed: false`）**无条件**返回
 * `needs-confirm{unit:'subtree'}`，不解析字节（损坏字节也一样先回待确认）；
 * 单文件首次调用走 {@link VfsIoPort.planBatchIngest}，有同名冲突回
 * `needs-confirm{unit:'file'}`，无冲突直接写入。调用方确认后带同一份字节再调一次。
 *
 * 错误通道迁移四期/六期：路径解析 / 体积闸 / 解析失败走返回值 `Result.err`；
 * 导入事务链仍按边界抛出（VFS_IMPORT_FAILED 等）。
 */
export interface VfsIoPort {
    import(req: VfsImportRequest): Promise<Result<VfsImportOutcome, AppError>>;

    export(req: VfsExportRequest): Promise<Result<Uint8Array, AppError>>;

    /**
   * 多路径 ZIP 导出：每个选中项做子树范围扫描，包内相对路径按去掉 baseDirectory
   * 前缀计算；目录生成目录标记条目，选中的空目录也保留标记。嵌套选中（目录与其
   * 子项同时选中）按先到先得去重，不重复打包；不存在的选中项静默跳过。
   * 与 {@link VfsIoPort.export} 的目录导出完全同构——单选目录
   * `exportZipOfPaths({baseDirectory: D, paths: [D]})` 的产物与目录导出一致。
   */
    exportZipOfPaths(req: VfsExportZipOfPathsRequest): Promise<Result<Uint8Array, AppError>>;

    planBatchIngest(
        targetDir: string,
        entries: readonly BatchIngestRawEntry[]
    ): Promise<Result<BatchIngestPlan, AppError>>;

    /**
   * 非 session 通道：单事务整批 apply；任一项失败 → 整批回滚。
   */
    applyBatchIngest(
        targetDir: string,
        plan: BatchIngestPlan,
        options: BatchApplyOptions
    ): Promise<Result<BatchApplyReport, AppError>>;

    /**
   * session 通道：按 writer 逐文件执行；部分失败保留已成功项并汇总 Report。
   */
    applyBatchIngestWithWriter(p: BatchApplyWithWriterParams): Promise<Result<BatchApplyReport, AppError>>;

    planBatchExport(
        logicalPaths: readonly string[]
    ): Promise<Result<BatchExportPlan, AppError>>;

    /**
   * ZIP 子树归档导出（R3 编排，核心一份）：路径归一 → zip 导出 → 归档断言
   * （`assertDepth` 承载两端既定差异：desktop `'magic'` / mobile `'complete'`，
   * 红线 R3）→ 命名链。命名链与 desktop 现链逐字对齐：精确项目根取项目名
   * （查不到项目回落 `fallbackName ?? 'workspace.zip'`）→ 子树末段 →
   * `fallbackName ?? 'workspace.zip'`；覆盖名（desktop `req.fileName` / mobile
   * 表单值）由调用方在拿到 `fileName` 后自行覆盖，不经本成员。
   */
    exportZipArchive(p: { path: string; fallbackName?: string; assertDepth: ZipArchiveCheckDepth }): Promise<Result<{bytes: Uint8Array; fileName: string}, AppError>>;

    /**
   * ZIP 字节直写导入（R3 编排，核心一份）：归档断言（`assertDepth` 承载两端
   * 既定差异，红线 R3）→ 已确认子树整替换导入。确认协议不经本成员——desktop
   * handler 的「未确认映射回 `VFS_ZIP_NOT_CONFIRMED`」与 mobile hook 的确认
   * 弹窗各留两端；核心收到字节时确认已成立，故返回只有 done 形态。
   */
    importZipArchive(p: { bytes: Uint8Array; targetPath: string; assertDepth: ZipArchiveCheckDepth }): Promise<Result<VfsZipImportOutcome, AppError>>;
}
