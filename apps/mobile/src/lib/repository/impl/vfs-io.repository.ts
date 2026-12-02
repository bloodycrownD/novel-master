/**
 * VFS 导入导出的 mobile 侧收口（spec mobile-03 Step 12）：选文件（pick）→ 统一
 * 导入（importBytes 两段式）与导出落盘（exportBytes）三个入口。
 *
 * core 侧按 format 分支的确认协议在 `VfsIoService`（zip / 角色卡未确认时无条件
 * needs-confirm；单文件按 plan 冲突判）；本模块只保留系统文件 UI（picker / 另存为）、
 * ZIP 归档检查与另存名推导。DocumentIo 的错误槽位以 throw 传递，本模块统一解包
 * 成 `Result.err`（repository 是 hook 的错误边界）。
 */
import {types} from '@react-native-documents/picker';
import {AppError, Result} from '@novel-master/core/errors';
import {Encoding} from '@novel-master/core/common';
import {
    VfsZipArchive,
    VfsZipPath,
    CHARACTER_CARD_MAX_INPUT_BYTES,
    type VfsExportRequest,
    type VfsImportFormat,
    type VfsImportOutcome,
    type VfsIoService,
    type VfsScope,
} from '@novel-master/core/vfs';
import {CharacterCardDocumentPick, DocumentIo, type PickAndReadOptions, VfsSingleFileDocumentPick} from '@/lib/repository/impl/document-io.repository';
import {RnFileIo} from '@/lib/repository/impl/rn-file-io.repository';
import type {MobileNovelMasterRuntime} from '@/runtime/types';

/** 根目录导出的备用名：项目已删除或域无 projectId 时使用。 */
const WORKSPACE_FALLBACK_ZIP_NAME = 'workspace.zip';

/** 单文件导入的读取上限（32MB 量级，与 zip 解压闸同量级）：整包读进 JS 堆前的 stat 预检。 */
const VFS_SINGLE_FILE_MAX_INPUT_BYTES = 32 * 1024 * 1024;

/** 未知扩展名时 saveDocuments 的 MIME 兜底（knownTypesForExtension 返回 []）。 */
const FALLBACK_EXPORT_MIME_TYPE = 'text/plain';

/** {@link VfsIoRepository.pickImportBytes} 的产物：字节 + 原件名（单文件格式落库为 relativePath）。 */
export type PickedImportBytes = {readonly bytes: Uint8Array; readonly fileName: string};

/** {@link VfsIoRepository.importBytes} 的参数：依赖（io）与语义参数收口成对象。 */
export type ImportBytesParams = {
    readonly io: VfsIoService;
    readonly scope: VfsScope;
    readonly format: VfsImportFormat;
    /** 目标目录（逻辑路径）；空串按根目录 `/` 处理。 */
    readonly targetDir: string;
    readonly bytes: Uint8Array;
    readonly fileName: string;
    /** 两段式的段位：false = 首调（探测冲突），true = 用户确认后的写入。 */
    readonly confirmed: boolean;
};

/** {@link VfsIoRepository.exportBytes} 的参数。 */
export type ExportBytesParams = {
    readonly io: VfsIoService;
    readonly runtime: MobileNovelMasterRuntime;
    readonly scope: VfsScope;
    readonly format: 'zip' | 'file';
    /** zip = 目录逻辑路径；file = 文件逻辑路径。 */
    readonly path: string;
    /** 另存为默认名覆盖（技能包 ZIP 导出走这里时指定）。 */
    readonly fileName?: string;
};

export namespace VfsIoRepository {
    /**
   * 选导入文件 + 拷缓存 + 读字节 + 按格式预检：zip 归档完整性、角色卡文件名与
   * 48MB 体积、单文件 32MB 体积。用户取消返回 `Result.ok(null)`（静默，不提示）。
   */
    export async function pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>> {
        let pickOptions: PickAndReadOptions;
        if (format === 'zip') {
            pickOptions = {
                mimeTypes: [types.zip],
                localFileName: 'import.zip',
                buildCopyError: copyError => new AppError('VFS_ZIP_INVALID_ARCHIVE', {detail: copyError ?? 'failed to copy picked ZIP into app cache'}),
                buildMissingError: fsPath => new AppError('VFS_ZIP_INVALID_ARCHIVE', {detail: `ZIP file not found at ${fsPath}`}),
            };
        } else if (format === 'character-card') {
            pickOptions = {
                mimeTypes: CharacterCardDocumentPick.importPickTypes(),
                fallbackLocalFileName: 'character-card.json',
                // assertFileName 槽位只认 throw：校验失败从 Result 原样解包成 throw 中止导入。
                assertFileName: name => {
                    const check = DocumentIo.assertCharacterCardFileName(name);
                    if (!check.ok) {
                        // nm-throw: keep — 校验槽位契约只认 throw（zod preprocess 同款例外）：Result 失败位原样解包中止导入
                        throw check.error;
                    }
                },
                // 读取前 stat 预检：巨型卡片不进整读/解析链，避免原生 OOM；与 core 的 bytes.length 闸门同阈值双保险。
                maxBytes: CHARACTER_CARD_MAX_INPUT_BYTES,
                buildTooLargeError: sizeBytes =>
                    new AppError('VFS_CHARACTER_CARD_TOO_LARGE', {descriptor: {key: 'error.vfs.character_card_too_large.input' as const, params: {size_bytes: sizeBytes, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES}}}),
                buildCopyError: copyError => new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: copyError ?? '无法读取所选角色卡文件'}),
                buildMissingError: fsPath => new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: `角色卡文件不存在：${fsPath}`}),
            };
        } else {
            pickOptions = {
                mimeTypes: VfsSingleFileDocumentPick.pickTypes(),
                // 缓存目录里的固定临时名：原件名走 pickAndReadFileWithMeta 的 fileName 返回。
                localFileName: 'import.bin',
                maxBytes: VFS_SINGLE_FILE_MAX_INPUT_BYTES,
                buildTooLargeError: sizeBytes => new AppError('VFS_SINGLE_FILE_TOO_LARGE', {sizeBytes, maxBytes: VFS_SINGLE_FILE_MAX_INPUT_BYTES}),
                buildCopyError: copyError => new AppError('VFS_SINGLE_FILE_READ_FAILED', {reason: copyError ?? ''}),
                buildMissingError: fsPath => new AppError('VFS_SINGLE_FILE_NOT_FOUND', {path: fsPath}),
            };
        }
        try {
            const picked = await DocumentIo.pickAndReadFileWithMeta(pickOptions);
            if (picked == null) {
                return Result.ok(null);
            }
            // 读字节后的按格式预检：zip 归档完整性（EOCD）；角色卡 / 单文件的体积闸已由 maxBytes 承接。
            if (format === 'zip') {
                const archiveCheck = VfsZipArchive.assert(picked.bytes, 'complete');
                if (!archiveCheck.ok) return Result.err(archiveCheck.error);
            }
            return Result.ok(picked);
        } catch (err) {
            // DocumentIo 槽位抛出的已知错误是 AppError，原样收进 Result；其余异常（如误传兜底）包成导入失败码。
            if (err instanceof AppError) {
                return Result.err(err);
            }
            return Result.err(new AppError('VFS_IMPORT_FAILED', {detail: err instanceof Error ? err.message : String(err)}));
        }
    }

    /**
   * 统一导入入口：把已选字节打包成 core 请求。两段式编排（首调探测 → 弹确认 →
   * 同一份字节确认写入）由调用方（useVfsTransfer）持有，确认协议在 core。
   */
    export async function importBytes(p: ImportBytesParams): Promise<Result<VfsImportOutcome, AppError>> {
        return p.io.import(p.scope, {format: p.format, targetDir: p.targetDir, bytes: p.bytes, fileName: p.fileName, overwriteConfirmed: p.confirmed});
    }

    /** 统一导出入口：core 取字节 → zip 另存（归档检查 + 名字回退）或单文件另存（MIME 推导）。 */
    export async function exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>> {
        // zip 的目录路径在此归一：空白→根、去尾斜杠、非法路径拦下（单文件路径由 core 的批量导出校验）。
        const dirPath: Result<string, AppError> = p.format === 'zip' ? VfsZipPath.resolveDirectoryPath(p.path) : Result.ok(p.path);
        if (!dirPath.ok) return Result.err(dirPath.error);
        const exported = await p.io.export(p.scope, {format: p.format, path: dirPath.value} satisfies VfsExportRequest);
        if (!exported.ok) return Result.err(exported.error);
        const bytes = exported.value;
        if (p.format === 'zip') {
            const archiveCheck = VfsZipArchive.assert(bytes, 'complete');
            if (!archiveCheck.ok) return Result.err(archiveCheck.error);
            // zip 名四级回退：覆盖名 > 子目录末段 > 项目名 > 备用名；项目名解析失败不阻断导出。
            const base = VfsZipPath.baseNameFromPath(dirPath.value);
            let zipName: string;
            if (p.fileName != null) {
                zipName = p.fileName;
            } else if (base != null) {
                zipName = `${base}.zip`;
            } else {
                zipName = WORKSPACE_FALLBACK_ZIP_NAME;
                const projectId = (p.scope as {projectId?: string}).projectId;
                if (projectId != null) {
                    try {
                        const project = await p.runtime.projects.get(projectId);
                        if (project.ok) zipName = `${project.value.name}.zip`;
                    } catch {
                        // 解析失败回退备用名。
                    }
                }
            }
            return Result.ok(await DocumentIo.exportBytes({fileName: zipName, mimeType: 'application/zip', write: tmpPath => RnFileIo.blobFs().writeFile(tmpPath, Encoding.bytesToBase64(bytes), 'base64')}));
        }
        // 单文件另存：名字取路径末段；MIME 按扩展名查系统已知表，无扩展名或未知的兜底 text/plain（saveDocuments 必填）。
        const normalizedPath = p.path.replace(/\/+$/, '');
        const pathIndex = normalizedPath.lastIndexOf('/');
        const name = pathIndex === -1 ? normalizedPath : normalizedPath.slice(pathIndex + 1);
        const dotIndex = name.lastIndexOf('.');
        const extension = dotIndex > 0 ? name.slice(dotIndex + 1) : '';
        const mimeType = DocumentIo.knownTypesForExtension(extension)[0] ?? FALLBACK_EXPORT_MIME_TYPE;
        return Result.ok(await DocumentIo.exportBytes({fileName: name, mimeType, write: tmpPath => RnFileIo.blobFs().writeFile(tmpPath, Encoding.bytesToBase64(bytes), 'base64')}));
    }
}
