/**
 * 文档导入/导出的统一编排层（services/C-2 收编）。
 *
 * 导出侧：CacheDir 临时文件 → saveDocuments → DocumentPick.isUserCancelled →
 * 返回 'saved'/'cancelled' → finally unlink，保证取消/失败都不留脏文件。
 * 导入侧：pick → keepLocalCopy 落 caches → localUriToFsPath → 读文件。
 * 各业务域的错误类型（VfsZipError / AppError 等）通过
 * build*Error 回调注入，避免这层反向依赖具体业务。
 *
 * DocumentPick（系统选择器封装，用户取消归一为 null）也在本文件；导入格式的
 * MIME 白名单是业务规则，住在 vfs-io.repository。契约见 ../port/document-io.port.ts。
 */
import {errorCodes, isErrorWithCode, isKnownType, keepLocalCopy, pick, saveDocuments, type DocumentPickerOptions, type DocumentPickerResponse} from '@react-native-documents/picker';
import {Encoding} from '@novel-master/core/common';
import {LogFactory} from '@novel-master/core/common';
import type {DocumentIoPort, DocumentPickPort, ExportViaPickerOptions, PickedFileWithMeta, PickedLocalFile, PickAndReadOptions, PickLocalFileOptions} from '../port/document-io.port';
import {AppToast} from '@/lib/app-toast';
import {coreT} from '@/lib/utils/i18n/core';
import {Container} from '@/lib/container';
import type {FileIoPort} from '../../file-io/port/file-io.port';

/** 读字节段耗时打点（spec Step 0 三段之一）：与 core 解析/分片共用同一 scope。 */
const log = LogFactory.create('vfs.import');

/**
 * 所选项既无自带名、又无兜底名时的最终占位名。
 *
 * WHY 必须是常量：单文件导入把 fileName 直接当 VFS 的 relativePath，
 * 空名会让落点退化成目录级路径，必须保证非空。
 */
const DEFAULT_PICKED_FILE_NAME = 'import.bin';

/**
 * 文档选择器通用封装。
 *
 * 用户取消在两端形态不同：iOS 上 pick() 直接 reject
 * （OPERATION_CANCELED，message 为英文 "user canceled..."），
 * Android 上 resolve 空数组。这里统一归一为返回 null，
 * 并弹中文 toast「已取消」，避免英文报错漏到调用方的 catch 里。
 */
export const DocumentPick: DocumentPickPort = {
    /** 判定文档选择/保存错误是否为用户主动取消（iOS reject 形态）。 */
    isUserCancelled(error: unknown): boolean {
        return isErrorWithCode(error) && error.code === errorCodes.OPERATION_CANCELED;
    },

    /** 单选文档；用户取消返回 null（并提示「已取消」），其余错误原样抛出。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async pickSingle(options: Pick<DocumentPickerOptions, 'type'>): Promise<DocumentPickerResponse | null> {
        let file: DocumentPickerResponse | undefined;
        try {
            [file] = await pick({type: options.type, allowMultiSelection: false});
        } catch (error) {
            if (DocumentPick.isUserCancelled(error)) {
                AppToast.show(coreT({key: "ui.common.cancelled"}));
                return null;
            }
            // nm-throw: keep — 与 @react-native-documents/picker 官方 SDK 的边界：pick() 失败只以 reject 上行（无 Result 通道）；本层只归一用户取消为 null，非取消错误原样透传给上层 document-io 编排层的 throw 通道，由业务域 catch 映射
            throw error;
        }
        if (file == null) {
            AppToast.show(coreT({key: "ui.common.cancelled"}));
            return null;
        }
        return file;
    }
}

export class DocumentIo implements DocumentIoPort {
    /** 文件机制（登记行 fileIoRepository）：方法体调用时才查登记表，不攥本代实例。 */
    private get fileIo(): FileIoPort {
        return Container.get('fileIoRepository');
    }

    /** 已知扩展名 → MIME 列表（无法识别时返回空数组；services/C-4 收编）。 */
    knownTypesForExtension(ext: string): string[] {
        try {
            const info = isKnownType({kind: 'extension', value: ext});
            return [info.mimeType].filter((value): value is string => typeof value === 'string' && value.length > 0);
        } catch {
            return [];
        }
    }

    /**
   * 把内容经系统「另存为」对话框导出：先写 CacheDir 临时文件，再弹保存 UI；
   * 无论成功、取消还是失败，都在 finally 里清理临时文件，避免污染缓存。
   */
    async exportBytes(options: ExportViaPickerOptions): Promise<'saved' | 'cancelled'> {
        const fs = this.fileIo.blobFs();
        const tmpPath = `${fs.dirs.CacheDir}/${options.fileName}`;
        try {
            await options.write(tmpPath);
            const [result] = (await saveDocuments({sourceUris: [this.fileIo.toFileUri(tmpPath)], mimeType: options.mimeType, fileName: options.fileName, copy: options.copy ?? true})) ?? [];
            if (result?.error) {
                // nm-throw: keep — 与 @react-native-documents/picker 官方 SDK 的边界：saveDocuments 把失败装在返回值的 error 字段（不 reject），本层转成 throw 交给上层编排层 throw 通道，由业务域 catch 映射
                throw new Error(result.error);
            }
            return 'saved';
        } catch (error) {
            if (DocumentPick.isUserCancelled(error)) {
                return 'cancelled';
            }
            // nm-throw: keep — 本项目约定（document-io.port 的失败通道定为 throw）：非取消错误原样上抛，依赖方是业务域 catch（cloud-sync 等）做错误映射（本文件头约定的 throw 通道）
            throw error;
        } finally {
            await fs.unlink(tmpPath).catch(() => undefined);
        }
    }

    /** 选一个文档并拷入 caches 目录，返回本地 fs 路径；用户取消返回 null。 */
    async pickToLocalPath(options: PickLocalFileOptions): Promise<PickedLocalFile | null> {
        const file = await DocumentPick.pickSingle({type: [...options.mimeTypes]});
        if (file == null) {
            return null;
        }
        options.assertFileName?.(file.name);
        const originalName = typeof file.name === 'string' && file.name.trim() !== '' ? file.name : options.fallbackLocalFileName;
        const fileName = options.localFileName ?? originalName ?? DEFAULT_PICKED_FILE_NAME;
        const [copyResult] = await keepLocalCopy({files: [{uri: file.uri, fileName}], destination: 'cachesDirectory'});
        if (copyResult.status !== 'success') {
            // nm-throw: keep — 与 @react-native-documents/picker SDK 的边界：keepLocalCopy 以返回值的 status/copyError 表达失败（不 reject）；本层按 document-io.port 槽位契约以注入的 buildCopyError 抛出（错误类型由业务域注入、避免本层反向依赖业务），依赖方是 pickAndRead* 调用链的业务域 catch
            throw options.buildCopyError?.(copyResult.copyError) ?? new Error(copyResult.copyError ?? coreT({key: 'ui.vfs.document_read_failed'}));
        }
        return {
            fsPath: this.fileIo.localUriToFsPath(copyResult.localUri),
            fileName: originalName,
        };
    }

    /**
   * 选一个文档并整包读为字节，**连同原件名一起返回**；用户取消返回 null。
   *
   * 链路：pick → keepLocalCopy → stat 预检（maxBytes）→ 读字节。fileName 是原件名，
   * 单文件导入要用它当 VFS 的 relativePath。`maxBytes` 与 `buildTooLargeError`
   * 必须成对传或都不传，只传其一则预检整体不生效。
   */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async pickAndReadFileWithMeta(options: PickAndReadOptions): Promise<PickedFileWithMeta | null> {
        const picked = await this.pickToLocalPath(options);
        if (picked == null) {
            return null;
        }
        const fs = this.fileIo.blobFs();
        if (options.maxBytes != null && options.buildTooLargeError != null) {
            // stat 失败（权限/时序等）放行走原流程。
            const size: unknown = await fs
                .stat(picked.fsPath)
                .then(value => value.size)
                .catch(() => undefined);
            if (typeof size === 'number' && size > options.maxBytes) {
                // nm-throw: keep — 本项目约定（document-io.port 槽位契约）：maxBytes 体积闸是本项目设计的预检（SDK 无此机制），超限以注入的 buildTooLargeError 抛出，依赖方是调用链的业务域 catch（如 VFS 导入收口成 Result）
                throw options.buildTooLargeError(size);
            }
        }
        if (!(await fs.exists(picked.fsPath))) {
            // nm-throw: keep — 本项目约定（document-io.port 槽位契约）：读前 exists 预检是本项目设计的闸门，文件缺失以注入的 buildMissingError 抛出，依赖方是调用链的业务域 catch
            throw options.buildMissingError?.(picked.fsPath) ?? new Error(coreT({key: 'ui.vfs.document_missing', params: {fs_path: picked.fsPath}}));
        }
        const started = Date.now();
        const base64 = await fs.readFile(picked.fsPath, 'base64');
        const bytes = Encoding.base64ToBytes(base64);
        log.info('read bytes', {ms: Date.now() - started, bytes: bytes.length});
        return {
            bytes,
            fileName: picked.fileName ?? DEFAULT_PICKED_FILE_NAME,
        };
    }

    /** 选一个文档并以 UTF-8 文本读出；用户取消返回 null。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async pickAndReadText(options: PickLocalFileOptions): Promise<string | null> {
        const picked = await this.pickToLocalPath(options);
        if (picked == null) {
            return null;
        }
        return this.fileIo.blobFs().readFile(picked.fsPath, 'utf8');
    }
}
