/**
 * VFS 导入导出仓储的契约（选文件 → core 两段式导入 / 导出落盘），实现见 ../impl/vfs-io.repository.ts。
 * DocumentIo 的错误槽位以 throw 传递，实现统一解包成 `Result.err`（repository 是 hook 的错误边界）。
 */
import type {ProjectService} from '@novel-master/core/chat';
import type {AppError, Result} from '@novel-master/core/errors';
import type {VfsImportFormat, VfsImportOutcome, VfsIoService, VfsScope} from '@novel-master/core/vfs';

/** `pickImportBytes` 的产物：字节 + 原件名（单文件格式落库为 relativePath）。 */
export type PickedImportBytes = {readonly bytes: Uint8Array; readonly fileName: string};

/** `importBytes` 的参数：依赖（io）与语义参数收口成对象。 */
export type ImportBytesParams = {
    readonly io: VfsIoService;
    readonly scope: VfsScope;
    readonly format: VfsImportFormat;
    /** 目标目录（逻辑路径）；空串按根目录 `/` 处理。 */
    readonly targetDir: string;
    readonly bytes: Uint8Array;
    readonly fileName: string;
    /** 两段式的首位：false = 首调（探测冲突），true = 用户确认后的写入。 */
    readonly confirmed: boolean;
};

/** `exportBytes` 的参数。 */
export type ExportBytesParams = {
    readonly io: VfsIoService;
    /** 仅 zip 名回退分支用（子目录末段取不到时查项目名）；`'file'` 格式不读。 */
    readonly projects?: Pick<ProjectService, 'get'>;
    readonly scope: VfsScope;
    readonly format: 'zip' | 'file';
    /** zip = 目录逻辑路径，file = 文件逻辑路径。 */
    readonly path: string;
    /** 另存为的默认名覆盖（技能包 ZIP 导出走这里时指定）。 */
    readonly fileName?: string;
};

export interface VfsIoPort {
    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。zip 格式额外做归档完整性预检。 */
    pickImportBytes: (format: VfsImportFormat) => Promise<Result<PickedImportBytes | null, AppError>>;
    importBytes: (p: ImportBytesParams) => Promise<Result<VfsImportOutcome, AppError>>;
    /** 统一导出入口：core 取字节 → zip 另存为（归档检查 + 名字回退）或单文件另存（MIME 按扩展名查）。 */
    exportBytes: (p: ExportBytesParams) => Promise<Result<'saved' | 'cancelled', AppError>>;
}
