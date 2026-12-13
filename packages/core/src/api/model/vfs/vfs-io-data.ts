/**
 * VFS 导入导出与批量 ingest/export 的请求数据契约（`@novel-master/core/model/vfs`）。
 *
 * 自原 `internal/domain/model/vfs/vfs-io-service.ts` 逐字搬出：能力接口
 * {@link VfsIoPort} 与逐文件写入执行器 `BatchIngestWriter` 归位
 * `internal/domain/manager/vfs/vfs-io-port.manager.ts`（管理器层的原子能力接口），
 * 本文件只留不带 Promise 成员的纯数据。
 *
 * @module api/model/vfs/vfs-io-data
 */

import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";

/** 导入格式：ZIP 子树整替换 / 单文件 / 角色卡。 */
export type VfsImportFormat = "zip" | "file" | "character-card";

/** 统一导入请求；`overwriteConfirmed` 为 false 时 zip / 角色卡不解析字节直接回 needs-confirm。 */
export type VfsImportRequest = {
    readonly format: VfsImportFormat;
    /** 目标目录（全树绝对路径；空串按根目录 `/` 处理）。 */
    readonly targetDir: string;
    readonly bytes: Uint8Array;
    /** 原件名：单文件格式即落库的相对路径。 */
    readonly fileName: string;
    readonly overwriteConfirmed: boolean;
};

/**
 * 导入结果：完成（含计数）或需确认（冲突未覆盖）。
 * zip / 角色卡首次调用恒回 `needs-confirm{unit:'subtree', conflicts: []}`（字节未解析）。
 */
export type VfsImportOutcome =
    | { readonly kind: "done"; readonly written: number; readonly skipped: number }
    | { readonly kind: "needs-confirm"; readonly conflicts: readonly string[]; readonly unit: "subtree" | "file" };

/** 统一导出请求：zip 导出子树，file 导出单个文件。 */
export type VfsExportRequest = {
    readonly format: "zip" | "file";
    readonly path: string;
};

/** 一组路径的 ZIP 导出请求（mobile 多选导出）：paths 为选中项（文件或目录）的树内绝对路径。 */
export type VfsExportZipOfPathsRequest = {
    /** 包内相对路径的基准目录（多选场景即当前目录），选中项去掉这段前缀得到 entry 名。 */
    readonly baseDirectory: string;
    readonly paths: readonly string[];
};

/** 宿主传入的原始 ingest 条目（文件字节或显式空目录）。 */
export type BatchIngestRawEntry =
    | {
            readonly relativePath: string;
            readonly kind: "file";
            readonly bytes: Uint8Array;
        }
    | {
            readonly relativePath: string;
            readonly kind: "directory";
        };

/** plan 通过 UTF-8 校验后的可写文件。 */
export interface BatchIngestPlanEntry {
    readonly relativePath: string;
    /** 已通过 UTF-8 校验的文本内容 */
    readonly content: string;
}

/** 目标处已存在的冲突（默认覆盖前需确认）。 */
export interface BatchConflict {
    readonly logicalPath: string;
    readonly reason: "exists";
}

/**
 * apply 完成后的汇总。
 * 路径均为域内逻辑 path（以 `/` 为根）。
 */
export interface BatchApplyReport {
    /** 已成功写入的文件逻辑路径（默认不含 mkdir 目录节点） */
    readonly written: string[];
    /** 预检或策略性未写：非法 UTF-8、用户跳过冲突等；非异常 */
    readonly skipped: string[];
    /** 执行期异常未写成功的项（message 为失败原因文本或 descriptor，如 batch_ingest_partial） */
    readonly failed: ReadonlyArray<{
        readonly path: string;
        readonly message: string | CoreMessageDescriptor;
    }>;
}

/** plan 阶段检测到的 file/directory 类型冲突。 */
interface BatchIngestTypeConflict {
    readonly logicalPath: string;
    readonly message: string;
}

/** planBatchIngest 结果。 */
export interface BatchIngestPlan {
    readonly writes: readonly BatchIngestPlanEntry[];
    /** 需显式 mkdir 的空目录逻辑路径（已含 targetDir 前缀） */
    readonly mkdirPaths: readonly string[];
    readonly conflicts: readonly BatchConflict[];
    /** 非法 UTF-8；相对路径形式，与输入 relativePath 对齐 */
    readonly skippedBinary: readonly string[];
    /** 同批次内 file/dir 互斥路径冲突；apply 前须处理，不得静默写入 */
    readonly typeConflicts: readonly BatchIngestTypeConflict[];
}

/** 导出规划中的单个文件。 */
interface BatchExportFileEntry {
    /** 相对导出根的路径（无 leading `/`） */
    readonly relativePath: string;
    readonly content: string;
}

/** planBatchExport 的一条跳过记录（不丢数据、只报告）。 */
export interface BatchExportSkip {
    /** 被跳过的逻辑路径（含 leading `/`） */
    readonly logicalPath: string;
    /** 跳过原因（当前仅 `DUPLICATE_RELATIVE_PATH`） */
    readonly reason: "DUPLICATE_RELATIVE_PATH" | string;
}

/** planBatchExport 结果。 */
export interface BatchExportPlan {
    readonly files: readonly BatchExportFileEntry[];
    /** 相对导出根的空目录（无 leading `/`，无 trailing `/`） */
    readonly mkdirPaths: readonly string[];
    /**
   * 被去重跳过、**没有进 `files`** 的选中项。
   *
   * ⚠️ **可选字段**：`BatchExportPlan` 对外导出，加必填字段会让
   * 任何手写对象字面量（含 apps 侧测试夹具）报 TS2741。
   * ⚠️ 这**不是死字段**：锚点改父目录只消掉了「纯多选文件」这一类碰撞，
   * 文件与目录同选时的相对路径碰撞依然存在，必须有地方把它报出来——
   * 否则 ZIP 里会静默少文件而 UI 零提示。
   */
    readonly skipped?: readonly BatchExportSkip[];
}

export interface BatchApplyOptions {
    /** 有冲突时须为 true，否则整批不写 */
    readonly overwriteConfirmed: boolean;
}
