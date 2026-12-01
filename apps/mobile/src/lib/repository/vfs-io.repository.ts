/**
 * Mobile VFS ZIP export/import via Core service + system file UI.
 * Export: temp cache file + platform "Save as" (local destination).
 * Import: document picker + keepLocalCopy + confirmed full replace.
 *
 * ZIP 基名推导、目录路径规范化与归档完整性校验都在 core（`@novel-master/core/vfs`）；
 * 本模块只保留 picker / 缓存落盘。
 */
import {types} from '@react-native-documents/picker';
import {AppError, Result} from '@novel-master/core/errors';
import {Encoding} from '@novel-master/core/common';
import {
    VfsServiceFactory,
    VfsZipArchive,
    VfsZipPath,
    CHARACTER_CARD_MAX_INPUT_BYTES,
    type VfsScope,
    type VfsZipImportOptions,
    type BatchApplyReport,
    type BatchIngestPlan,
    type VfsBatchIoService,
    type CharacterCardImportOptions,
} from '@novel-master/core/vfs';
import {DocumentIo, type PickAndReadOptions} from '@/services/document-io';
import {RnFileIo} from '@/services/rn-file-io';
import {VfsSingleFileDocumentPick} from '@/services/vfs-single-file-document-pick';
import {CharacterCardDocumentPick} from '@/services/character-card-document-pick';
import type {MobileNovelMasterRuntime} from '@/runtime/types';

/** 根目录导出的备用名：项目已删除或域无 projectId 时使用。 */
const WORKSPACE_FALLBACK_ZIP_NAME = 'workspace.zip';

/**
 * 导出 VFS 子树为 ZIP：默认名 = 覆盖名（fileName） > 子目录末段 > 根目录项目名
 * > 备用名；仅作保存框默认值，用户可改。
 */
type ExportVfsZipOptions = {
    readonly directoryPath?: string;
    readonly fileName?: string;
};

type ImportVfsZipOptions = Pick<VfsZipImportOptions, 'confirmed'> & {
    readonly directoryPath?: string;
};

export namespace VfsZipService {
    export async function exportZip(runtime: MobileNovelMasterRuntime, scope: VfsScope, options: ExportVfsZipOptions = {}): Promise<Result<'saved' | 'cancelled', AppError>> {
        const directoryPathResult = VfsZipPath.resolveDirectoryPath(options.directoryPath);
        if (!directoryPathResult.ok) return Result.err(directoryPathResult.error);
        const directoryPath = directoryPathResult.value;
        const zipSvc = VfsServiceFactory.createZipIo(runtime.conn);
        const exported = await zipSvc.export(scope, {directoryPath});
        if (!exported.ok) return Result.err(exported.error);
        const bytes = exported.value;
        const archiveCheck = VfsZipArchive.assert(bytes, 'complete');
        if (!archiveCheck.ok) return Result.err(archiveCheck.error);

        // zip 名四级回退：覆盖名 > 子目录末段 > 项目名 > 备用名；项目名解析失败回退备用名，不阻断导出。
        const base = VfsZipPath.baseNameFromPath(directoryPath);
        let zipName: string;
        if (options.fileName != null) {
            zipName = options.fileName;
        } else if (base != null) {
            zipName = `${base}.zip`;
        } else {
            const projectId = (scope as {projectId?: string}).projectId;
            zipName = WORKSPACE_FALLBACK_ZIP_NAME;
            if (projectId != null) {
                try {
                    const project = await runtime.projects.get(projectId);
                    if (project.ok) zipName = `${project.value.name}.zip`;
                } catch {
                    // 解析失败回退备用名。
                }
            }
        }

        return Result.ok(await DocumentIo.exportBytes({
            fileName: zipName,
            mimeType: 'application/zip',
            write: tmpPath => RnFileIo.blobFs().writeFile(tmpPath, Encoding.bytesToBase64(bytes), 'base64'),
        }));
    }

    /** 选 zip + 拷入缓存 + 读字节（导入链路共用）；用户取消返回 null（`Result.ok(null)`）。 */
    export async function pickBytes(): Promise<Result<Uint8Array | null, AppError>> {
        const pickOptions: PickAndReadOptions = {
            mimeTypes: [types.zip],
            localFileName: 'import.zip',
            // nm-style: keep-public — DocumentIo 回调槽位，构造即形态、无可内联的调用点
            buildCopyError: copyError => new AppError('VFS_ZIP_INVALID_ARCHIVE', {detail: copyError ?? 'failed to copy picked ZIP into app cache'}),
            buildMissingError: fsPath => new AppError('VFS_ZIP_INVALID_ARCHIVE', {detail: `ZIP file not found at ${fsPath}`}),
        };
        const bytes = await DocumentIo.pickAndReadBytes(pickOptions);
        if (bytes == null) {
            return Result.ok(null);
        }
        const archiveCheck = VfsZipArchive.assert(bytes, 'complete');
        if (!archiveCheck.ok) return Result.err(archiveCheck.error);
        return Result.ok(bytes);
    }

    // nm-style: keep-public — vfs-zip.service.test.ts 多用例直接 import 断言；4 个 file-manager 集成测试 mock 模块接缝，测试锁名（锁名随成员迁移为 VfsZipService.importZip，消费点波次同步）
    export async function importZip(runtime: MobileNovelMasterRuntime, scope: VfsScope, options: ImportVfsZipOptions): Promise<Result<void, AppError>> {
        const picked = await pickBytes();
        if (!picked.ok) return Result.err(picked.error);
        if (picked.value == null) {
            return Result.ok(undefined);
        }
        const zipBytes = picked.value;

        const directoryPathResult = VfsZipPath.resolveDirectoryPath(options.directoryPath);
        if (!directoryPathResult.ok) return Result.err(directoryPathResult.error);
        const zipSvc = VfsServiceFactory.createZipIo(runtime.conn);
        return zipSvc.import(scope, zipBytes, {
            confirmed: options.confirmed,
            directoryPath: directoryPathResult.value,
        });
    }
}

/**
 * Mobile VFS 单文件导入导出：直调 core 的 batch-io 服务 + 系统文件 UI。
 *
 * 导入：文档选择器 → 读字节（带原件名）→ planBatchIngest 单条目 → 有同名冲突
 * 先返回覆盖确认请求（不落库）→ 用户确认后 applyBatchIngest。
 * 导出：planBatchExport 单元素 → 取出唯一文件 → 经「另存为」写 utf8。
 *
 * 口径（spec D6/D7）：
 * - **不走** pickAndReadText：`readFile utf8` 会把任意二进制静默解码成乱码写进
 *   VFS（比 core 跳过后更糟的静默损坏）。这里只读字节，二进制由 core 的
 *   tryDecodeUtf8 判进 skippedBinary，再由 UI 明示跳过。
 * - 导入直写 DB（与 zip 导入同口径），不走 userVfsTurn 之类的编辑链路约定；
 *   session scope 下 core 会顺带清该会话的提示词缓存（R5）。
 */

/**
 * 单文件导入的读取上限（32MB 量级，与 zip 解压闸同量级）。
 *
 * WHY：整包读进 JS 堆，超大文件在 Hermes 上有 OOM 风险，故读前用 stat 预检拦掉
 * （与 core 的 bytes.length 闸门双保险）。
 */
const VFS_SINGLE_FILE_MAX_INPUT_BYTES = 32 * 1024 * 1024;

/** 未知扩展名时 saveDocuments 的 MIME 兜底（knownTypesForExtension 返回 []）。 */
const FALLBACK_EXPORT_MIME_TYPE = 'text/plain';

/** 覆盖确认请求：确认前不落库；`confirm()` 复用本次已选字节完成写入。 */
interface VfsSingleFileConfirmRequest {
    readonly status: 'needs-confirm';
    /** 同名冲突数量（= core 报的 conflicts 条数）。 */
    readonly conflictCount: number;
    /** 将要写入的逻辑路径所属的原件名，供确认文案使用。 */
    readonly fileName: string;
    /**
   * 用户确认覆盖后的落库入口。
   *
   * WHY 挂闭包而不是让调用方二次调用导入：picker 里选出来的字节必须和
   * 「用户看到的那个待覆盖文件」是同一份，二次调用会再弹一次选择器，
   * 用户可能改选另一个文件，等于用确认框给别的文件开了覆盖。
   */
    readonly confirm: () => Promise<Result<VfsSingleFileAppliedResult, AppError>>;
}

/** 已落库的结果。 */
interface VfsSingleFileAppliedResult {
    readonly status: 'applied';
    readonly report: BatchApplyReport;
    /**
   * plan 阶段被判非 UTF-8 而跳过的相对路径（非空时 UI 应明示「跳过 N 个非
   * UTF-8 文件」）。
   */
    readonly skippedBinary: readonly string[];
}

type VfsSingleFileImportResult = {readonly status: 'cancelled'} | VfsSingleFileConfirmRequest | VfsSingleFileAppliedResult;

interface VfsSingleFileImportOptions {
    /** 目标目录（逻辑路径）；空/缺省按根目录 `/` 处理。 */
    readonly targetDir?: string;
}

export namespace VfsSingleFileService {
    /** 用已选字节执行覆盖落库（overwriteConfirmed: true；plan 已在手）。 */
    async function applySingleFileImport(batchIo: VfsBatchIoService, scope: VfsScope, targetDir: string, plan: BatchIngestPlan): Promise<Result<VfsSingleFileAppliedResult, AppError>> {
        const applied = await batchIo.applyBatchIngest(scope, targetDir, plan, {overwriteConfirmed: true});
        if (!applied.ok) return Result.err(applied.error);
        return Result.ok({status: 'applied', report: applied.value, skippedBinary: [...plan.skippedBinary]});
    }

    /**
   * 导入单个文件到 VFS。
   *
   * picker 取消（`pickSingle` 内部已 toast「已取消」）→ 静默返回
   * `cancelled`，不触达 core；同名冲突 → 返回 `needs-confirm` 且**不** apply；
   * 其余（含二进制被判跳过）→ apply 并返回 `applied`。
   */
    // nm-style: keep-public — 单文件导入的 service 对外入口（picker → plan → 确认/落库的唯一编排点），生产单点是消费 hook 的正常形态
    export async function importFile(runtime: MobileNovelMasterRuntime, scope: VfsScope, options: VfsSingleFileImportOptions = {}): Promise<Result<VfsSingleFileImportResult, AppError>> {
        const pickOptions: PickAndReadOptions = {
            mimeTypes: VfsSingleFileDocumentPick.pickTypes(),
            // 缓存目录里的固定临时名：原件名走 fileName 返回，不靠落盘名反推。
            localFileName: 'import.bin',
            maxBytes: VFS_SINGLE_FILE_MAX_INPUT_BYTES,
            buildTooLargeError: sizeBytes => new AppError('VFS_SINGLE_FILE_TOO_LARGE', {sizeBytes, maxBytes: VFS_SINGLE_FILE_MAX_INPUT_BYTES}),
            // nm-style: keep-public — DocumentIo 回调槽位，构造即形态、无可内联的调用点
            buildCopyError: copyError => new AppError('VFS_SINGLE_FILE_READ_FAILED', {reason: copyError ?? ''}),
            buildMissingError: fsPath => new AppError('VFS_SINGLE_FILE_NOT_FOUND', {path: fsPath}),
        };
        const picked = await DocumentIo.pickAndReadFileWithMeta(pickOptions);
        if (picked == null) {
            return Result.ok({status: 'cancelled'});
        }

        const targetDir = options.targetDir == null || options.targetDir.trim() === '' ? '/' : options.targetDir;
        const batchIo = VfsServiceFactory.createBatchIo(runtime.conn);
        const planned = await batchIo.planBatchIngest(scope, targetDir, [{relativePath: picked.fileName, kind: 'file', bytes: picked.bytes}]);
        if (!planned.ok) return Result.err(planned.error);
        const plan = planned.value;

        if (plan.conflicts.length > 0) {
            return Result.ok({
                status: 'needs-confirm',
                conflictCount: plan.conflicts.length,
                fileName: picked.fileName,
                // nm-style: keep-public — needs-confirm 结果契约的回调字段（接口声明），非独立函数无内联面；测试经它触发落库
                // confirm 契约必须是回调：picker 字节与确认写入是同一份（见接口注释）。
                confirm: () => applySingleFileImport(batchIo, scope, targetDir, plan),
            });
        }
        return applySingleFileImport(batchIo, scope, targetDir, plan);
    }

    /**
   * 导出单个 VFS 文件到用户指定位置。
   *
   * `logicalPath` 必须是**文件**：core 的 planBatchExport 对目录会递归整棵子树，
   * 这里按 spec D4 的口径校验 files.length === 1，误传目录直接报错不写盘。
   */
    // nm-style: keep-public — 单文件导出的 service 对外入口，生产单点是消费 hook 的正常形态
    export async function exportFile(runtime: MobileNovelMasterRuntime, scope: VfsScope, logicalPath: string): Promise<Result<'saved' | 'cancelled', AppError>> {
        const batchIo = VfsServiceFactory.createBatchIo(runtime.conn);
        const planned = await batchIo.planBatchExport(scope, [logicalPath]);
        if (!planned.ok) return Result.err(planned.error);
        const plan = planned.value;
        if (plan.files.length !== 1) {
            return Result.err(new AppError('VFS_SINGLE_FILE_EXPORT_TARGET_INVALID', {logicalPath}));
        }

        const file = plan.files[0]!;
        // 相对路径取末段（单文件导出的 relativePath 即 basename，这里兜住异常形态）。
        const normalizedPath = file.relativePath.replace(/\/+$/, '');
        const pathIndex = normalizedPath.lastIndexOf('/');
        const fileName = pathIndex === -1 ? normalizedPath : normalizedPath.slice(pathIndex + 1);
        // 取扩展名（不含点）；无点或点开头（`.gitignore`）返回空串。
        const dotIndex = fileName.lastIndexOf('.');
        const extension = dotIndex > 0 ? fileName.slice(dotIndex + 1) : '';
        // knownTypesForExtension 依赖原生模块，未知扩展名返回 []（测试环境恒 []），
        // saveDocuments 的 mimeType 必填，故兜底不可省。
        const mimeType = DocumentIo.knownTypesForExtension(extension)[0] ?? FALLBACK_EXPORT_MIME_TYPE;

        // VFS 内容本就是 core 解码过的 UTF-8 文本，走 utf8 直写，不绕 base64。
        const exportResult = await DocumentIo.exportBytes({fileName, mimeType, write: tmpPath => RnFileIo.blobFs().writeFile(tmpPath, file.content, 'utf8')});
        return Result.ok(exportResult);
    }
}

/**
 * Mobile VFS character-card import via Core service + system file UI.
 * Flow: confirmed Alert (caller) → picker png/json → importFromBytes.
 */

type CharacterCardImportRequest = Pick<CharacterCardImportOptions, 'confirmed'> & {
    readonly directoryPath?: string;
};

export const VfsCharacterCardService = {
    /** 导入角色卡：picker 取消返回 ok（静默）；其余透传 core 的 Result，失败不 throw，由调用方判 `!ok`。 */
    async import(runtime: MobileNovelMasterRuntime, scope: VfsScope, options: CharacterCardImportRequest): Promise<Result<void, AppError>> {
        const pickOptions: PickAndReadOptions = {
            mimeTypes: CharacterCardDocumentPick.importPickTypes(),
            fallbackLocalFileName: 'character-card.json',
            // nm-style: keep-public — picker 回调槽位，构造即形态、无可内联的调用点
            // assertFileName 槽位只认 throw：校验失败从 Result 原样解包成 throw 中止导入。
            assertFileName: name => {
                const check = CharacterCardDocumentPick.assertFileName(name);
                if (!check.ok) {
                    // nm-throw: keep — 校验槽位契约只认 throw（zod preprocess 同款例外）：Result 失败位原样解包中止导入
                    throw check.error;
                }
            },
            // 读取前 stat 预检：巨型卡片不进整读/解析链，避免原生 OOM；
            // 与 core 层 importFromBytes 的 bytes.length 闸门同阈值双保险。
            maxBytes: CHARACTER_CARD_MAX_INPUT_BYTES,
            buildTooLargeError: sizeBytes =>
                new AppError('VFS_CHARACTER_CARD_TOO_LARGE', {descriptor: {key: 'error.vfs.character_card_too_large.input' as const, params: {size_bytes: sizeBytes, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES}}}),
            // nm-style: keep-public — DocumentIo 回调槽位，构造即形态、无可内联的调用点
            buildCopyError: copyError => new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: copyError ?? '无法读取所选角色卡文件'}),
            buildMissingError: fsPath => new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: `角色卡文件不存在：${fsPath}`}),
        };
        const bytes = await DocumentIo.pickAndReadBytes(pickOptions);
        if (bytes == null) {
            return Result.ok(undefined);
        }

        const directoryPath = options.directoryPath == null || options.directoryPath.trim() === '' ? '/' : options.directoryPath;
        const svc = VfsServiceFactory.createCharacterCardImport(runtime.conn);
        return svc.importFromBytes(scope, bytes, {
            confirmed: options.confirmed,
            directoryPath,
        });
    },
} as const;
