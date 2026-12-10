/**
 * VFS 导入导出统一契约：按 format 分支的 import/export + 批量 ingest/export 协议
 * + R3 的 zip 归档两成员。声明本体按 nm-code-style §6.1 住 `domain/model/vfs/`
 * （不带 .port——manager 协作对象 VfsZipIoManager / VfsBatchIoManager 以
 * `Pick<VfsIoService,…>` 注入消费，被低层消费的能力契约留 model 层）；
 * `api/service/vfs/port/vfs-io.port.ts` 自本文件整面转出，服务端口既有导入
 * 路径不变（use-state/usage-stats 同款「model 单源 + port 转出」先例）。
 *
 * zip / 角色卡 / 批量三条链路的实现住在 domain/manager/vfs 的三个协作对象里
 * （VfsZipIoManager / CharacterCardImportManager / VfsBatchIoManager）；
 * service/vfs/impl/vfs-io.service 是对它们的分支门面
 * （旧 vfs-zip-io.port / vfs-batch-io.port / character-card-import.port 已删除，
 * batch 数据类型原样迁入本文件）。
 *
 * @module domain/model/vfs/vfs-io-service
 */

import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
import type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
export type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";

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
   * ⚠️ **可选字段**：`BatchExportPlan` 经 `public/vfs.ts` 对外导出，加必填字段会让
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

/** session 通道批量 apply 参数对象（>4 参收口，{@link VfsIoService.applyBatchIngestWithWriter}）。 */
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
 * VFS 导入导出统一服务。
 *
 * import/export 按 format 分支；plan / apply / writer / batch export 四个批量成员
 * 从 VfsBatchIoService 原样迁入（签名不变），桌面端批量导入、单文件另存、拖拽导出
 * staging 三条链路继续使用。
 *
 * 确认协议：zip / 角色卡首次调用（`overwriteConfirmed: false`）**无条件**返回
 * `needs-confirm{unit:'subtree'}`，不解析字节（损坏字节也一样先回待确认）；
 * 单文件首次调用走 {@link VfsIoService.planBatchIngest}，有同名冲突回
 * `needs-confirm{unit:'file'}`，无冲突直接写入。调用方确认后带同一份字节再调一次。
 *
 * 错误通道迁移四期/六期：路径解析 / 体积闸 / 解析失败走返回值 `Result.err`；
 * 导入事务链仍按边界抛出（VFS_IMPORT_FAILED 等）。
 */
export interface VfsIoService {
    import(req: VfsImportRequest): Promise<Result<VfsImportOutcome, AppError>>;

    export(req: VfsExportRequest): Promise<Result<Uint8Array, AppError>>;

    /**
   * 多路径 ZIP 导出：每个选中项做子树范围扫描，包内相对路径按去掉 baseDirectory
   * 前缀计算；目录生成目录标记条目，选中的空目录也保留标记。嵌套选中（目录与其
   * 子项同时选中）按先到先得去重，不重复打包；不存在的选中项静默跳过。
   * 与 {@link VfsIoService.export} 的目录导出完全同构——单选目录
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
