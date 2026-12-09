/**
 * VFS 导入导出仓储的契约（选文件 → core 两段式导入 / 导出落盘），实现见 ../impl/vfs-io.repository.ts。
 * DocumentIo 的错误槽位以 throw 传递，实现统一解包成 `Result.err`（repository 是 hook 的错误边界）。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome, VfsIoService} from '@novel-master/core/service/vfs';

/** `pickImportBytes` 的产物：字节 + 原件名（单文件格式落库为 relativePath）。 */
export type PickedImportBytes = {readonly bytes: Uint8Array; readonly fileName: string};

/** vfsIoRepo 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 vfsIoRepo 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface VfsIoRepositoryDeps {
    /** core VFS IO 工厂：importBytes / exportBytes 每次调用现建实例（镜像 runtime.vfsIo()）。 */
    readonly vfsIo: () => VfsIoService;
}

/** `importBytes` 的参数：语义参数收口成对象（io 经 deps 现取，不再随参携带）。 */
export type ImportBytesParams = {
    readonly format: VfsImportFormat;
    /** 目标目录（树内绝对路径）；空串按根目录 `/` 处理。 */
    readonly targetDir: string;
    readonly bytes: Uint8Array;
    readonly fileName: string;
    /** 两段式的首位：false = 首调（探测冲突），true = 用户确认后的写入。 */
    readonly confirmed: boolean;
};

/** `exportBytes` 的参数（io 经 deps 现取，不再随参携带）。 */
export type ExportBytesParams = {
    readonly format: 'zip' | 'file';
    /** zip = 目录绝对路径，file = 文件绝对路径；paths 非空时是包内相对路径的基准目录（当前目录）。 */
    readonly path: string;
    /** 另存为的默认名覆盖（技能包 ZIP 导出走这里时指定）。 */
    readonly fileName?: string;
    /** 多选导出的选中项集合（树内绝对路径，文件或目录）；非空时走 core 的 exportZipOfPaths。 */
    readonly paths?: readonly string[];
};

export interface VfsIoPort {
    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。zip 格式额外做归档完整性预检。 */
    pickImportBytes: (format: VfsImportFormat) => Promise<Result<PickedImportBytes | null, AppError>>;
    importBytes: (p: ImportBytesParams) => Promise<Result<VfsImportOutcome, AppError>>;
    /** 统一导出入口：core 取字节 → zip 另存为（归档检查 + 名字回退）或单文件另存（MIME 按扩展名查）。 */
    exportBytes: (p: ExportBytesParams) => Promise<Result<'saved' | 'cancelled', AppError>>;
}
