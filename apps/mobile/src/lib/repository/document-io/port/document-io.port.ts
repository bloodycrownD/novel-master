/**
 * 系统文档选择器 / 另存为编排的契约，实现见 ../impl/document-io.repository.ts。
 * 各业务域的错误类型通过 build*Error 回调注入，这一层不认识具体业务。
 */
import type {DocumentPickerOptions, DocumentPickerResponse} from '@react-native-documents/picker';

export interface DocumentPickPort {
    /** 判定文档选择/保存错误是否为用户主动取消（iOS reject 形态）。 */
    isUserCancelled: (error: unknown) => boolean;
    /** 单选文档；用户取消返回 null（并提示「已取消」），其余错误原样抛出。 */
    pickSingle: (options: Pick<DocumentPickerOptions, 'type'>) => Promise<DocumentPickerResponse | null>;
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

export interface PickedLocalFile {
    readonly fsPath: string;
    /** 原件名（所选项自带名；为空时退到 `fallbackLocalFileName`，再无则 undefined），与本地落盘的临时名分开。 */
    readonly fileName?: string;
}

/** `pickAndReadFileWithMeta` 的返回值：字节 + 原件名（fileName 非空保证）。 */
export interface PickedFileWithMeta {
    readonly bytes: Uint8Array;
    /** 原件名；无自带名时退 `fallbackLocalFileName`，再无则 `import.bin`。 */
    readonly fileName: string;
}

export interface DocumentIoPort {
    /** 已知扩展名 → MIME 列表（无法识别时返回空数组）。 */
    knownTypesForExtension: (ext: string) => string[];
    /** 另存为：CacheDir 临时文件 → saveDocuments；用户取消返回 'cancelled'，临时文件总会清掉。 */
    exportBytes: (options: ExportViaPickerOptions) => Promise<'saved' | 'cancelled'>;
    /** 选一个文件并拷入 caches 目录，返回本地 fs 路径；用户取消返回 null。 */
    pickToLocalPath: (options: PickLocalFileOptions) => Promise<PickedLocalFile | null>;
    /** 选一个文件并整包读为字节，带原件名；用户取消返回 null。 */
    pickAndReadFileWithMeta: (options: PickAndReadOptions) => Promise<PickedFileWithMeta | null>;
    /** 选一个文件并以 UTF-8 文本读出；用户取消返回 null。 */
    pickAndReadText: (options: PickLocalFileOptions) => Promise<string | null>;
}
