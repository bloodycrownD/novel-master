/**
 * VFS 导入导出的手机端系统文件能力：弹系统选择器读字节与经系统另存为落盘。
 * 这是手机端的平台界面能力，不转发核心包的导入导出端口；核心的端口由
 * `api/vfs/vfs-io.service.ts` 的 `vfsIoService` 行承担。
 *
 * @module lib/manager/vfs-io-document.manager
 */
import {types} from '@react-native-documents/picker';
import {AppError, Cancelled, Completed, Encoding, Result} from '@novel-master/core/common';
import {CHARACTER_CARD_MAX_INPUT_BYTES} from '@novel-master/core/model/vfs';
import {Container} from '@/lib/container';
import type {DocumentIoPort, PickAndReadOptions} from '@/lib/repository/document-io/port/document-io.port';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import {coreT} from '@/lib/utils/i18n/core';

/** 单文件导入的读取上限（32MB 量级，与 zip 解压闸同量级）：整包读进 JS 堆前的 stat 预检。 */
const VFS_SINGLE_FILE_MAX_INPUT_BYTES = 32 * 1024 * 1024;

/** 未知扩展名时 saveDocuments 的 MIME 兜底（knownTypesForExtension 返回 []）。 */
const FALLBACK_EXPORT_MIME_TYPE = 'text/plain';

/** VFS 里常见的文本类扩展名（把系统已知的 MIME 也一并放进白名单）。 */
const TEXTUAL_EXTENSIONS = ['txt', 'md', 'json', 'yaml', 'yml', 'csv', 'html', 'log'];

/** 角色卡文件名的后缀白名单（.png 图片卡 / .json 定义卡）。 */
const CHARACTER_CARD_NAME_RE = /\.(png|json)$/i;

/** 角色卡输入超限的 i18n 文案键。 */
const CHARACTER_CARD_TOO_LARGE_INPUT_KEY = 'error.vfs.character_card_too_large.input' as const;

/**
 * VFS 单文件导入的选择器 MIME 白名单（形态照 YamlDocumentPick）。
 *
 * 口径说明：白名单只是「尽量把选择器过滤得准一点」，**不是安全边界**——
 * Downloads / 各家文件管理器经常把任意文件打成 application/octet-stream，
 * 白名单挡不住，最终把关在 core 的 UTF-8 校验（importFiles 判非 UTF-8 进
 * skippedBinary，由 UI 明示跳过），不做静默解码写库。
 */
const VfsSingleFileDocumentPick = {
    pickTypes(documentIo: DocumentIoPort): string[] {
        const fromExtensions = TEXTUAL_EXTENSIONS.flatMap(ext => documentIo.knownTypesForExtension(ext));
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
    },
} as const;

const CharacterCardDocumentPick = {
    importPickTypes(documentIo: DocumentIoPort): string[] {
        const fromExtensions = ['png', 'json'].flatMap(ext => documentIo.knownTypesForExtension(ext));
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
    },
} as const;

/** 校验角色卡文件名（.png / .json）；失败走 `Result.err`，由导入链解包成 throw。 */
function assertCharacterCardFileName(name: string | null | undefined): Result<void, AppError> {
    if (name == null || !CHARACTER_CARD_NAME_RE.test(name)) {
        return Result.err(new AppError('INFRA_VALIDATION_FAILED', {detail: coreT({key: 'ui.vfs.select_character_card'})}));
    }
    return Result.ok(undefined);
}

export class VfsIoDocumentManager {
    private get documentIoRepository(): DocumentIoPort {
        return Container.get('documentIoRepository');
    }

    private get fileIoRepository(): FileIoPort {
        return Container.get('fileIoRepository');
    }

    /** 按导入种类弹系统选择器读入字节；用户取消返回 `Cancelled`（取消走 Outcome 取消分支，不是错误）。 */
    async pickImportBytes(kind: 'zip' | 'characterCard' | 'file'): Promise<Result<Completed<{bytes: Uint8Array; fileName: string}> | Cancelled, AppError>> {
        const documentIo = this.documentIoRepository;
        let pickOptions: PickAndReadOptions;
        if (kind === 'zip') {
            pickOptions = {
                mimeTypes: [types.zip],
                localFileName: 'import.zip',
                buildCopyError: copyError => new AppError('VFS_ZIP_INVALID_ARCHIVE', {detail: copyError ?? 'failed to copy picked ZIP into app cache'}),
                buildMissingError: fsPath => new AppError('VFS_ZIP_INVALID_ARCHIVE', {detail: `ZIP file not found at ${fsPath}`}),
            };
        } else if (kind === 'characterCard') {
            pickOptions = {
                mimeTypes: CharacterCardDocumentPick.importPickTypes(documentIo),
                fallbackLocalFileName: 'character-card.json',
                // assertFileName 槽位只认 throw：校验失败从 Result 原样解包成 throw 中止导入。
                assertFileName: name => {
                    const check = assertCharacterCardFileName(name);
                    if (!check.ok) {
                        // nm-throw: keep — pickImportBytes 的 assertFileName 槽位契约只认 throw：校验失败转 throw 中止导入。
                        throw check.error;
                    }
                },
                // 读取前 stat 预检：巨型卡片不进整读/解析链，避免原生 OOM；与 core 的 bytes.length 闸门同阈值双保险。
                maxBytes: CHARACTER_CARD_MAX_INPUT_BYTES,
                buildTooLargeError: sizeBytes => {
                    const params = {size_bytes: sizeBytes, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES};
                    return new AppError('VFS_CHARACTER_CARD_TOO_LARGE', {descriptor: {key: CHARACTER_CARD_TOO_LARGE_INPUT_KEY, params}});
                },
                buildCopyError: copyError => {
                    const detail = copyError ?? coreT({key: 'ui.vfs.character_card_read_failed'});
                    return new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail});
                },
                buildMissingError: fsPath => {
                    const detail = coreT({key: 'ui.vfs.character_card_missing', params: {fs_path: fsPath}});
                    return new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail});
                },
            };
        } else {
            pickOptions = {
                mimeTypes: VfsSingleFileDocumentPick.pickTypes(documentIo),
                // 缓存目录里的固定临时名：原件名走 pickAndReadFileWithMeta 的 fileName 返回。
                localFileName: 'import.bin',
                maxBytes: VFS_SINGLE_FILE_MAX_INPUT_BYTES,
                buildTooLargeError: sizeBytes => new AppError('VFS_SINGLE_FILE_TOO_LARGE', {sizeBytes, maxBytes: VFS_SINGLE_FILE_MAX_INPUT_BYTES}),
                buildCopyError: copyError => new AppError('VFS_SINGLE_FILE_READ_FAILED', {reason: copyError ?? ''}),
                buildMissingError: fsPath => new AppError('VFS_SINGLE_FILE_NOT_FOUND', {path: fsPath}),
            };
        }
        try {
            const picked = await documentIo.pickAndReadFileWithMeta(pickOptions);
            if (picked == null) {
                return Result.ok(new Cancelled('user-stop'));
            }
            return Result.ok(new Completed(picked));
        } catch (err) {
            if (err instanceof AppError) {
                return Result.err(err);
            }
            return Result.err(new AppError('VFS_IMPORT_FAILED', {detail: err instanceof Error ? err.message : String(err)}));
        }
    }

    /** 经系统另存为把导出字节落盘；用户取消返回 `Cancelled`（取消走 Outcome 取消分支，不是错误）。 */
    async saveExportBytes(bytes: Uint8Array, fileName: string): Promise<Result<Completed<void> | Cancelled, AppError>> {
        const dotIndex = fileName.lastIndexOf('.');
        const extension = dotIndex > 0 ? fileName.slice(dotIndex + 1) : '';
        let mimeType = FALLBACK_EXPORT_MIME_TYPE;
        if (extension.toLowerCase() === 'zip') {
            mimeType = 'application/zip';
        } else {
            mimeType = this.documentIoRepository.knownTypesForExtension(extension)[0] ?? FALLBACK_EXPORT_MIME_TYPE;
        }
        try {
            const outcome = await this.documentIoRepository.exportBytes({
                fileName,
                mimeType,
                write: tmpPath => this.fileIoRepository.blobFs().writeFile(tmpPath, Encoding.bytesToBase64(bytes), 'base64'),
            });
            return Result.ok(outcome === 'cancelled' ? new Cancelled('user-stop') : new Completed(undefined));
        } catch (err) {
            if (err instanceof AppError) {
                return Result.err(err);
            }
            return Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: err instanceof Error ? err.message : String(err)}, {cause: err}));
        }
    }
}
