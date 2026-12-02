/**
 * 文档导入/导出的统一编排层（services/C-2 收编）。
 *
 * 导出侧：CacheDir 临时文件 → saveDocuments → DocumentPick.isUserCancelled →
 * 返回 'saved'/'cancelled' → finally unlink，保证取消/失败都不留脏文件。
 * 导入侧：pick → keepLocalCopy 落 caches → localUriToFsPath → 读文件。
 * 各业务域的错误类型（VfsZipError / AppError 等）通过
 * build*Error 回调注入，避免这层反向依赖具体业务。
 *
 * 同文件还住着三类选文件的原件：DocumentPick（系统选择器封装，用户取消归一
 * 为 null）与两个导入格式的 MIME 白名单（VfsSingleFileDocumentPick /
 * CharacterCardDocumentPick，消费方 vfs-io.repository）。
 */
import {errorCodes, isErrorWithCode, isKnownType, keepLocalCopy, pick, saveDocuments, types, type DocumentPickerOptions, type DocumentPickerResponse} from '@react-native-documents/picker';
import {Encoding} from '@novel-master/core/common';
import {LogFactory} from '@novel-master/core/log';
import {AppError, Result} from '@novel-master/core/errors';
import {AppToast} from '@/ui/toast/app-toast';
import {coreT} from '@/i18n/core';
import {RnFileIo} from '@/lib/repository/impl/rn-file-io.repository';

/** 读字节段耗时打点（spec Step 0 三段之一）：与 core 解析/分片共用同一 scope。 */
const log = LogFactory.create('vfs.import');

/** 角色卡文件名的后缀白名单（.png 图片卡 / .json 定义卡）。 */
const CHARACTER_CARD_NAME_RE = /\.(png|json)$/i;

/**
 * 所选项既无自带名、又无兜底名时的最终占位名。
 *
 * WHY 必须是常量：单文件导入把 fileName 直接当 VFS 的 relativePath，
 * 空名会让落点退化成目录级路径，必须保证非空。
 */
const DEFAULT_PICKED_FILE_NAME = 'import.bin';

/** VFS 里常见的文本类扩展名（把系统已知的 MIME 也一并放进白名单）。 */
const TEXTUAL_EXTENSIONS = ['txt', 'md', 'json', 'yaml', 'yml', 'csv', 'html', 'log'];

/**
 * 文档选择器通用封装。
 *
 * 用户取消在两端形态不同：iOS 上 pick() 直接 reject
 * （OPERATION_CANCELED，message 为英文 "user canceled..."），
 * Android 上 resolve 空数组。这里统一归一为返回 null，
 * 并弹中文 toast「已取消」，避免英文报错漏到调用方的 catch 里。
 */
export namespace DocumentPick {
    /** 判定文档选择/保存错误是否为用户主动取消（iOS reject 形态）。 */
    export function isUserCancelled(error: unknown): boolean {
        return isErrorWithCode(error) && error.code === errorCodes.OPERATION_CANCELED;
    }

    /** 单选文档；用户取消返回 null（并提示「已取消」），其余错误原样抛出。 */
    export async function pickSingle(options: Pick<DocumentPickerOptions, 'type'>): Promise<DocumentPickerResponse | null> {
        let file: DocumentPickerResponse | undefined;
        try {
            [file] = await pick({type: options.type, allowMultiSelection: false});
        } catch (error) {
            if (isUserCancelled(error)) {
                AppToast.show(coreT({key: "ui.common.cancelled"}));
                return null;
            }
            // nm-throw: keep — @react-native-documents/picker 官方 SDK 只以 reject 报错：catch 只归一用户取消为 null，非取消错误原样透传给上层 document-io 编排层的 throw 通道（该层 keep 约定：非取消错误由业务域 catch 映射）
            throw error;
        }
        if (file == null) {
            AppToast.show(coreT({key: "ui.common.cancelled"}));
            return null;
        }
        return file;
    }
}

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

export interface ExportViaPickerOptions {
    readonly fileName: string;
    readonly mimeType: string;
    /** 把内容写入临时文件（分块 ascii / base64 / utf8 由调用方决定）。 */
    readonly write: (tmpPath: string) => Promise<void>;
    /** saveDocuments 的 copy 参数，默认 true；备份大文件走 Platform 判定。 */
    readonly copy?: boolean;
}

export interface PickLocalFileOptions {
    /** 选择器的 MIME / UTType 过滤。 */
    readonly mimeTypes: readonly string[];
    /** keepLocalCopy 的固定落盘文件名（设置后忽略所选项自带名）。 */
    readonly localFileName?: string;
    /** 所选项无自带文件名时的兜底名。 */
    readonly fallbackLocalFileName?: string;
    /** keepLocalCopy 前的文件名校验（后缀断言等），抛错即中止导入。 */
    readonly assertFileName?: (name: string | null | undefined) => void;
    /** keepLocalCopy 失败时的错误构造（各业务域错误类型不同）。 */
    readonly buildCopyError?: (copyError: string | undefined) => Error;
}

export interface PickAndReadOptions extends PickLocalFileOptions {
    /** 拷入后的本地文件不存在时的错误构造（各业务域错误类型不同）。 */
    readonly buildMissingError?: (fsPath: string) => Error;
    /** 读取前的体积预检上限（字节）；stat 超过该值时不读字节直接抛错。 */
    readonly maxBytes?: number;
    /** 体积超过 maxBytes 时的错误构造（与 buildMissingError 一样由业务域注入）。 */
    readonly buildTooLargeError?: (sizeBytes: number) => Error;
}

interface PickedLocalFile {
    readonly fsPath: string;
    /**
   * **原件名**（所选项自带名；为空时退到 `fallbackLocalFileName`，再无则 undefined）。
   *
   * ⚠️ 与本地落盘名（`localFileName`）刻意分开：后者只是缓存目录里的临时名，
   * 会覆盖原件名；需要拿真实文件名决定业务落点的调用方（如单文件导入把它当
   * VFS 的 relativePath）必须读这个字段。
   */
    readonly fileName?: string;
}

/** `pickAndReadFileWithMeta` 的返回值：字节 + 原件名（fileName 非空保证）。 */
interface PickedFileWithMeta {
    readonly bytes: Uint8Array;
    /** 原件名；无自带名时退 `fallbackLocalFileName`，再无则 `import.bin`。 */
    readonly fileName: string;
}

export namespace DocumentIo {
    /** 已知扩展名 → MIME 列表（无法识别时返回空数组；services/C-4 收编）。 */
    export function knownTypesForExtension(ext: string): string[] {
        try {
            const info = isKnownType({kind: 'extension', value: ext});
            return [info.mimeType].filter((value): value is string => typeof value === 'string' && value.length > 0);
        } catch {
            return [];
        }
    }

    /** 校验角色卡文件名（.png / .json）；失败沿 `Result.err` 返回，由导入链解包为 throw 中止。 */
    export function assertCharacterCardFileName(name: string | null | undefined): Result<void, AppError> {
        if (name == null || !CHARACTER_CARD_NAME_RE.test(name)) {
            return Result.err(new AppError('INFRA_VALIDATION_FAILED', {detail: '请选择 .png 或 .json 文件'}));
        }
        return Result.ok(undefined);
    }

    /**
   * 把内容经系统「另存为」对话框导出：先写 CacheDir 临时文件，再弹保存 UI；
   * 无论成功、取消还是失败，都在 finally 里清理临时文件，避免污染缓存。
   */
    export async function exportBytes(options: ExportViaPickerOptions): Promise<'saved' | 'cancelled'> {
        const fs = RnFileIo.blobFs();
        const tmpPath = `${fs.dirs.CacheDir}/${options.fileName}`;
        try {
            await options.write(tmpPath);
            const [result] = (await saveDocuments({sourceUris: [RnFileIo.toFileUri(tmpPath)], mimeType: options.mimeType, fileName: options.fileName, copy: options.copy ?? true})) ?? [];
            if (result?.error) {
                // nm-throw: keep — 第三方 SDK（react-native-documents/picker）返回的错误，原样上抛由业务域映射
                throw new Error(result.error);
            }
            return 'saved';
        } catch (error) {
            if (DocumentPick.isUserCancelled(error)) {
                return 'cancelled';
            }
            // nm-throw: keep — 编排层契约：非取消错误原样上抛，由业务域 catch 映射（本文件头约定的 throw 通道）
            throw error;
        } finally {
            await fs.unlink(tmpPath).catch(() => undefined);
        }
    }

    /** 选一个文档并拷入 caches 目录，返回本地 fs 路径；用户取消返回 null。 */
    export async function pickToLocalPath(options: PickLocalFileOptions): Promise<PickedLocalFile | null> {
        const file = await DocumentPick.pickSingle({type: [...options.mimeTypes]});
        if (file == null) {
            return null;
        }
        options.assertFileName?.(file.name);
        const originalName = typeof file.name === 'string' && file.name.trim() !== '' ? file.name : options.fallbackLocalFileName;
        const fileName = options.localFileName ?? originalName ?? DEFAULT_PICKED_FILE_NAME;
        const [copyResult] = await keepLocalCopy({files: [{uri: file.uri, fileName}], destination: 'cachesDirectory'});
        if (copyResult.status !== 'success') {
            // nm-throw: keep — 编排层契约：失败以注入的 buildCopyError 抛给业务域 catch（本文件头约定的 throw 通道）
            throw options.buildCopyError?.(copyResult.copyError) ?? new Error(copyResult.copyError ?? '无法读取所选文件');
        }
        return {
            fsPath: RnFileIo.localUriToFsPath(copyResult.localUri),
            fileName: originalName,
        };
    }

    /** 选一个文档并整包读为字节；用户取消返回 null。
   *
   * 传入 `maxBytes` + `buildTooLargeError` 时，拿到本地拷贝路径后先 stat 预检
   * 体积，超限不进读取（避免整读巨型文件触发原生 OOM）；stat 失败容错放行，
   * 由 core 层的 bytes.length 闸门兜底。
   */
    export async function pickAndReadBytes(options: PickAndReadOptions): Promise<Uint8Array | null> {
        const picked = await pickToLocalPath(options);
        if (picked == null) {
            return null;
        }
        await assertLocalFileSizeWithin(picked.fsPath, options);
        return readLocalFileBytes(picked.fsPath, options.buildMissingError);
    }

    /**
   * 选一个文档并整包读为字节，**连同原件名一起返回**；用户取消返回 null。
   *
   * 与 `pickAndReadBytes` 同一条链路（pick → keepLocalCopy → stat 预检 → 读字节），
   * 差别只在多透出 fileName：单文件导入要用它当 VFS 的 relativePath，而
   * `pickAndReadBytes` 的裸字节形态不能改——现有两个调用方整体把它当 bytes 用。
   *
   * `maxBytes` 预检约定与 `pickAndReadBytes` 完全一致：两者必须成对传或都不传，
   * 只传其一则预检整体不生效。
   */
    export async function pickAndReadFileWithMeta(options: PickAndReadOptions): Promise<PickedFileWithMeta | null> {
        const picked = await pickToLocalPath(options);
        if (picked == null) {
            return null;
        }
        await assertLocalFileSizeWithin(picked.fsPath, options);
        const bytes = await readLocalFileBytes(picked.fsPath, options.buildMissingError);
        return {
            bytes,
            fileName: picked.fileName ?? DEFAULT_PICKED_FILE_NAME,
        };
    }

    /** 选一个文档并以 UTF-8 文本读出；用户取消返回 null。 */
    export async function pickAndReadText(options: PickLocalFileOptions): Promise<string | null> {
        const picked = await pickToLocalPath(options);
        if (picked == null) {
            return null;
        }
        return RnFileIo.blobFs().readFile(picked.fsPath, 'utf8');
    }

    /** stat 预检：超过 maxBytes 抛业务错误；stat 失败（权限/时序等）放行走原流程。 */
    async function assertLocalFileSizeWithin(fsPath: string, options: PickAndReadOptions): Promise<void> {
        if (options.maxBytes == null || options.buildTooLargeError == null) {
            return;
        }
        let stat: {size?: number} | null;
        try {
            // blobFs() 返回的即 fs 对象（与同文件既有用法一致）
            stat = await RnFileIo.blobFs().stat(fsPath);
        } catch {
            return;
        }
        if (stat != null && typeof stat.size === 'number' && stat.size > options.maxBytes) {
            // nm-throw: keep — 编排层契约：超限以注入的 buildTooLargeError 抛给业务域 catch（本文件头约定的 throw 通道）
            throw options.buildTooLargeError(stat.size);
        }
    }

    async function readLocalFileBytes(fsPath: string, buildMissingError?: (fsPath: string) => Error): Promise<Uint8Array> {
        const fs = RnFileIo.blobFs();
        const exists = await fs.exists(fsPath);
        if (!exists) {
            // nm-throw: keep — 编排层契约：文件缺失以注入的 buildMissingError 抛给业务域 catch（本文件头约定的 throw 通道）
            throw buildMissingError?.(fsPath) ?? new Error(`文件不存在: ${fsPath}`);
        }
        const started = Date.now();
        const base64 = await fs.readFile(fsPath, 'base64');
        const bytes = Encoding.base64ToBytes(base64);
        log.info('read bytes', {ms: Date.now() - started, bytes: bytes.length});
        return bytes;
    }
}
