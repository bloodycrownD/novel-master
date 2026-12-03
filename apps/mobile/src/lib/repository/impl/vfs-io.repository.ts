/**
 * VFS 导入导出的 mobile 侧收口（spec mobile-03 Step 12）：选文件（pick）→ 统一
 * 导入（importBytes 两段式）与导出落盘（exportBytes）三个入口。
 *
 * core 侧按 format 分支的确认协议在 `VfsIoService`（zip / 角色卡未确认时无条件
 * needs-confirm；单文件按 plan 冲突判）；本模块只保留系统文件 UI（picker / 另存为）、
 * ZIP 归档检查与另存名推导。DocumentIo 的错误槽位以 throw 传递，本模块统一解包
 * 成 `Result.err`（repository 是 hook 的错误边界）。契约见 ../port/vfs-io.port.ts。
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
import {DocumentIo} from '@/lib/repository/impl/document-io.repository';
import type {PickAndReadOptions} from '../port/document-io.port';
import type {ExportBytesParams, ImportBytesParams, PickedImportBytes, VfsIoPort} from '../port/vfs-io.port';
import {RnFileIo} from '@/lib/repository/impl/rn-file-io.repository';
import {coreT} from '@/i18n/core';

/** 根目录导出的备用名：项目已删除或域无 projectId 时使用。 */
const WORKSPACE_FALLBACK_ZIP_NAME = 'workspace.zip';

/** 单文件导入的读取上限（32MB 量级，与 zip 解压闸同量级）：整包读进 JS 堆前的 stat 预检。 */
const VFS_SINGLE_FILE_MAX_INPUT_BYTES = 32 * 1024 * 1024;

/** 未知扩展名时 saveDocuments 的 MIME 兜底（knownTypesForExtension 返回 []）。 */
const FALLBACK_EXPORT_MIME_TYPE = 'text/plain';

export type {ExportBytesParams, ImportBytesParams, PickedImportBytes};

/** VFS 里常见的文本类扩展名（把系统已知的 MIME 也一并放进白名单）。 */
const TEXTUAL_EXTENSIONS = ['txt', 'md', 'json', 'yaml', 'yml', 'csv', 'html', 'log'];

/** 角色卡文件名的后缀白名单（.png 图片卡 / .json 定义卡）。 */
const CHARACTER_CARD_NAME_RE = /\.(png|json)$/i;

/**
 * VFS 单文件导入的选择器 MIME 白名单（形态照 YamlDocumentPick）。
 *
 * 口径说明：白名单只是「尽量把选择器过滤得准一点」，**不是安全边界**——
 * Downloads / 各家文件管理器经常把任意文件打成 application/octet-stream，
 * 白名单挡不住，最终把关在 core 的 UTF-8 校验（plan 阶段判非 UTF-8 进
 * skippedBinary，由 UI 明示跳过），不做静默解码写库。
 */
export namespace VfsSingleFileDocumentPick {
    /** MIME / UTType filters for single-file VFS import（文本类白名单 + octet-stream 兜底）。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    export function pickTypes(): string[] {
        const fromExtensions = TEXTUAL_EXTENSIONS.flatMap(DocumentIo.knownTypesForExtension);
        return [
            types.plainText,
            types.json,
            'text/markdown',
            'text/html',
            'text/csv',
            'application/xml',
            'text/xml',
            ...fromExtensions,
            // WHY: Downloads / file managers often tag any file as octet-stream, so the
            // whitelist alone would block legitimate picks; the real gate is core's
            // UTF-8 check (skippedBinary), not this list.
            'application/octet-stream',
        ];
    }
}

export namespace CharacterCardDocumentPick {
    /** MIME / UTType filters for character-card import (PNG + JSON). */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    export function importPickTypes(): string[] {
        const fromExtensions = ['png', 'json'].flatMap(DocumentIo.knownTypesForExtension);
        return [
            types.images,
            types.json,
            types.plainText,
            'image/png',
            'application/json',
            ...fromExtensions,
            // WHY: Downloads / file managers often tag cards as octet-stream.
            'application/octet-stream',
        ];
    }
}

/** 校验角色卡文件名（.png / .json）；失败走 `Result.err`，由导入链解包成 throw。 */
// nm-style: keep-public — 抽出来才能单测（pickImportBytes 里唯一一处校验，另有 3 个用例直接调）
// nm-style: keep-bare — 同上：校验规则口可单测，不进 namespace（本文件其余是 VfsIoRepository 对象）
export function assertCharacterCardFileName(name: string | null | undefined): Result<void, AppError> {
    if (name == null || !CHARACTER_CARD_NAME_RE.test(name)) {
        return Result.err(new AppError('INFRA_VALIDATION_FAILED', {detail: coreT({key: 'ui.vfs.select_character_card'})}));
    }
    return Result.ok(undefined);
}

export const VfsIoRepository: VfsIoPort = {
    /**
   * 选导入文件 + 拷缓存 + 读字节 + 按格式预检：zip 归档完整性、角色卡文件名与
   * 48MB 体积、单文件 32MB 体积。用户取消返回 `Result.ok(null)`（静默，不提示）。
   */
    async pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>> {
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
                    const check = assertCharacterCardFileName(name);
                    if (!check.ok) {
                        // nm-throw: keep — 校验槽位契约只认 throw（zod preprocess 同款例外）：Result 失败位原样解包中止导入
                        throw check.error;
                    }
                },
                // 读取前 stat 预检：巨型卡片不进整读/解析链，避免原生 OOM；与 core 的 bytes.length 闸门同阈值双保险。
                maxBytes: CHARACTER_CARD_MAX_INPUT_BYTES,
                buildTooLargeError: sizeBytes =>
                    new AppError('VFS_CHARACTER_CARD_TOO_LARGE', {descriptor: {key: 'error.vfs.character_card_too_large.input' as const, params: {size_bytes: sizeBytes, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES}}}),
                buildCopyError: copyError => new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: copyError ?? coreT({key: 'ui.vfs.character_card_read_failed'})}),
                // nm-style: keep-public — document-io 端口槽位成员，消费方是端口实现
                buildMissingError: fsPath => new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: coreT({key: 'ui.vfs.character_card_missing', params: {fs_path: fsPath}})}),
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
    },

    /**
   * 统一导入入口：把已选字节打包成 core 请求。两段式编排（首调探测 → 弹确认 →
   * 同一份字节确认写入）由调用方（useVfsTransfer）持有，确认协议在 core。
   */
    async importBytes(p: ImportBytesParams): Promise<Result<VfsImportOutcome, AppError>> {
        return p.io.import(p.scope, {format: p.format, targetDir: p.targetDir, bytes: p.bytes, fileName: p.fileName, overwriteConfirmed: p.confirmed});
    },

    /** 统一导出入口：core 取字节 → zip 另存（归档检查 + 名字回退）或单文件另存（MIME 推导）。 */
    async exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>> {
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
                if (projectId != null && p.projects != null) {
                    try {
                        const project = await p.projects.get(projectId);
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
