/**
 * VfsIoRepository 单测（Step 12 收口后合并原 vfs-zip / vfs-single-file /
 * vfs-character-card 三个门面测试）。
 *
 * 覆盖：pickImportBytes 按格式预检（zip 归档完整性 / 角色卡名与体积 / 单文件
 * 体积）与取消静默；importBytes 的 core 请求打包（两段式同源字节的基础）；
 * exportBytes 的 zip 另存（名字四级回退）与单文件另存（MIME 兜底）。
 * core 的确认协议（needs-confirm 两段式）在 DefaultVfsIoService 侧测试覆盖，
 * 本文件锁的是 mobile 侧打包与落盘形态。
 */
import {AppError, AppErrorOps} from '@novel-master/core/common';
import {Encoding} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {VfsIoPort} from '@novel-master/core/service/vfs';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/lib/utils/i18n/core';

const mockPick = jest.fn();
const mockKeepLocalCopy = jest.fn();
const mockSaveDocuments = jest.fn();
const mockWriteFile = jest.fn();
const mockReadFile = jest.fn();
const mockExists = jest.fn();
const mockStat = jest.fn();
const mockUnlink = jest.fn();
const mockIoImport = jest.fn();
const mockIoExport = jest.fn();
const mockIoExportZipArchive = jest.fn();

// 树内实现已切登记表取件：Container.get 接 fake-services 槽（documentIoRepository / fileIoRepository
// 两个槽装真实例——它们各自直接吃下方 jest.mock 的 RN 模块，行为与旧模块级依赖一致）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';
import {VfsIoRepository} from '@/lib/repository/vfs-io/impl/vfs-io.repository';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';

/** 核心命名链替身（返回形状同 vfs-zip-io.manager.exportZipArchive）：非项目根走末段，根/空白走 fallback。 */
function stubExportZipArchiveDefault(): void {
    mockIoExportZipArchive.mockImplementation(async (p: {path: string; fallbackName?: string}) => {
        const trimmed = p.path.replace(/\/+$/, '');
        const base = trimmed === '' || trimmed === '/' ? null : trimmed.slice(trimmed.lastIndexOf('/') + 1) || null;
        return {ok: true as const, value: {bytes: VALID_ZIP_BYTES, fileName: base != null ? `${base}.zip` : (p.fallbackName ?? 'workspace.zip')}};
    });
}

/** core io 替身（模块级：登记表口径在它之上建一次被测仓储，jest.fn 在 beforeEach 重置）。 */
const io = {import: mockIoImport, export: mockIoExport, exportZipArchive: mockIoExportZipArchive} as never as VfsIoPort;
/** 被测仓储：假 vfsIo 服务实例直接登记为核心条目（构造参数整改后核心行缓存的就是实例）后 new。
 *  vfsApi 槽装真实例：FormatError.format 的 VFS 分支经它现取核心 vfsParts 行（无状态纯格式化），文案断言照钉真实格式化结果。 */
fakeServices('documentIoRepository', new DocumentIo());
fakeServices('fileIoRepository', new RnFileIo());
fakeServices('vfsApi', new VfsRepositoryApi());
CoreServices.install({vfsIo: io});
const repo = new VfsIoRepository();

jest.mock('@react-native-documents/picker', () => ({
    pick: (...args: unknown[]) => mockPick(...args),
    saveDocuments: (...args: unknown[]) => mockSaveDocuments(...args),
    keepLocalCopy: (...args: unknown[]) => mockKeepLocalCopy(...args),
    types: {zip: 'application/zip', json: 'application/json', plainText: 'text/plain', images: 'image/*'},
    errorCodes: {OPERATION_CANCELED: 'OPERATION_CANCELED'},
    isErrorWithCode: (err: unknown) =>
        typeof err === 'object' && err != null && 'code' in err && (err as {code: string}).code === 'OPERATION_CANCELED',
    // 测试环境恒不识别扩展名 → knownTypesForExtension 恒 []（正是 MIME 兜底要覆盖的形态）
    isKnownType: () => undefined,
}));

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: {
        fs: {
            dirs: {CacheDir: '/cache'},
            writeFile: (...args: unknown[]) => mockWriteFile(...args),
            readFile: (...args: unknown[]) => mockReadFile(...args),
            exists: (...args: unknown[]) => mockExists(...args),
            stat: (...args: unknown[]) => mockStat(...args),
            unlink: (...args: unknown[]) => mockUnlink(...args),
        },
    },
}));

/** 含 EOCD 的最小有效 ZIP（fflate zipSync 单文件 a.md）。 */
const VALID_ZIP_BYTES = new Uint8Array([
    80, 75, 3, 4, 20, 0, 0, 0, 8, 0, 98, 80, 205, 92, 67, 190, 183, 232, 3, 0, 0,
    0, 1, 0, 0, 0, 4, 0, 0, 0, 97, 46, 109, 100, 75, 4, 0, 80, 75, 1, 2, 20, 0,
    20, 0, 0, 0, 8, 0, 98, 80, 205, 92, 67, 190, 183, 232, 3, 0, 0, 0, 1, 0, 0, 0,
    4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 97, 46, 109, 100, 80,
    75, 5, 6, 0, 0, 0, 0, 1, 0, 1, 0, 50, 0, 0, 0, 37, 0, 0, 0, 0, 0,
]);
const VALID_ZIP_BASE64 =
    'UEsDBBQAAAAIAGJQzVxDvrfoAwAAAAEAAAAEAAAAYS5tZEsEAFBLAQIUABQAAAAIAGJQzVxDvrfoAwAAAAEAAAAEAAAAAAAAAAAAAAAAAAAAAABhLm1kUEsFBgAAAAABAAEAMgAAACUAAAAAAA==';

/** 仅有 local header、无 EOCD 的截断 ZIP。 */
const TRUNCATED_ZIP_BASE64 = 'UEsDBBQAAAAIAAAAAAAAAAAAAAAAAAAAAAA=';

/** Minimal UTF-8 JSON character card (description only). */
const CARD_JSON = JSON.stringify({spec: 'chara_card_v2', data: {description: 'hello'}});
const CARD_BASE64 = globalThis.btoa(CARD_JSON);

/** 选中文件在 blob 层的 base64 载荷（btoa 只吃 Latin-1，用 ASCII 内容）。 */
const FILE_BYTES_BASE64 = globalThis.btoa('hi');
const FILE_BYTES = new Uint8Array([0x68, 0x69]);

describe('VfsIoRepository', () => {

    /** keepLocalCopy 成功 + 读出指定 base64 的默认桩。 */
    function stubPickedRead(base64: string, localUri = 'file:///cache/import.bin'): void {
        mockKeepLocalCopy.mockResolvedValue([{status: 'success', localUri, sourceUri: 'content://picked'}]);
        mockExists.mockResolvedValue(true);
        mockReadFile.mockResolvedValue(base64);
    }

    beforeEach(() => {
        mockPick.mockReset();
        mockKeepLocalCopy.mockReset();
        mockSaveDocuments.mockReset();
        mockWriteFile.mockReset();
        mockReadFile.mockReset();
        mockExists.mockReset();
        mockStat.mockReset();
        mockUnlink.mockReset();
        mockIoImport.mockReset();
        mockIoExport.mockReset();
        mockIoExportZipArchive.mockReset();
        mockIoImport.mockResolvedValue({ok: true, value: {kind: 'done', written: 1, skipped: 0}});
        mockIoExport.mockResolvedValue({ok: true, value: VALID_ZIP_BYTES});
        stubExportZipArchiveDefault();
        mockSaveDocuments.mockResolvedValue([{uri: 'content://saved', name: 'x', error: null}]);
        mockWriteFile.mockResolvedValue(undefined);
        mockStat.mockResolvedValue({path: '/cache/import.bin', size: 5});
        mockUnlink.mockResolvedValue(undefined);
        mockPick.mockResolvedValue([{uri: 'content://downloads/x', name: 'x'}]);
        stubPickedRead(VALID_ZIP_BASE64, 'file:///cache/import.zip');
    });

    describe('pickImportBytes', () => {
        it('zip：经 keepLocalCopy 与 blob 读出字节，返回字节 + 原件名', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/x.zip', name: 'x.zip'}]);
            const picked = await repo.pickImportBytes('zip');
            if (!picked.ok) throw picked.error;
            expect(mockKeepLocalCopy).toHaveBeenCalledWith(expect.objectContaining({
                files: [{uri: 'content://downloads/x.zip', fileName: 'import.zip'}],
                destination: 'cachesDirectory',
            }));
            expect(mockReadFile).toHaveBeenCalledWith('/cache/import.zip', 'base64');
            // 字面量与 base64 载荷手工维护可能有 ±2 字节漂移，以 base64 真源解码结果为基准。
            expect(picked.value).toEqual({bytes: Encoding.base64ToBytes(VALID_ZIP_BASE64), fileName: 'x.zip'});
        });

        it('zip：截断缺 EOCD 的字节 pick 不再预检（R3 起归档断言收进 core 的 import 链，错误码 VFS_ZIP_INVALID_ARCHIVE 由 core 测试锁）', async () => {
            stubPickedRead(TRUNCATED_ZIP_BASE64);
            const picked = await repo.pickImportBytes('zip');
            if (!picked.ok) throw picked.error;
            // 字节原样返回（原件名 x），坏归档由 importBytes 的 core 链拦下。
            expect(picked.value.fileName).toBe('x');
        });

        it('zip：picker 取消静默返回 null，不拷缓存不读字节', async () => {
            mockPick.mockResolvedValue([]);
            const picked = await repo.pickImportBytes('zip');
            expect(picked).toEqual({ok: true, value: null});
            expect(mockKeepLocalCopy).not.toHaveBeenCalled();
        });

        it('角色卡：经 keepLocalCopy 与 blob 读出字节（原件名透传）', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/card.json', name: 'card.json'}]);
            stubPickedRead(CARD_BASE64, 'file:///cache/card.json');
            const picked = await repo.pickImportBytes('character-card');
            if (!picked.ok) throw picked.error;
            expect(mockReadFile).toHaveBeenCalledWith('/cache/card.json', 'base64');
            expect(picked.value).toEqual({bytes: new TextEncoder().encode(CARD_JSON), fileName: 'card.json'});
        });

        it('角色卡：非 png/json 文件名回 Result.err，不触达 core', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/x.zip', name: 'x.zip'}]);
            const picked = await repo.pickImportBytes('character-card');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            // 文案走 catalog：与 coreT 的返回值比对，core 重建前后都成立。
            expect(FormatError.format(failure)).toContain(coreT({key: 'ui.vfs.select_character_card'}));
            expect(mockKeepLocalCopy).not.toHaveBeenCalled();
        });

        it('角色卡：48MB+ 文件在 stat 预检被拦（VFS_CHARACTER_CARD_TOO_LARGE），不读字节', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/big.png', name: 'big.png'}]);
            const oversize = 49 * 1024 * 1024;
            mockStat.mockResolvedValue({path: '/cache/card.json', size: oversize});
            stubPickedRead(CARD_BASE64);

            const picked = await repo.pickImportBytes('character-card');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            expect(AppErrorOps.is(failure, 'VFS_CHARACTER_CARD_TOO_LARGE')).toBe(true);
            expect(mockReadFile).not.toHaveBeenCalled();
        });

        it('角色卡：picker 取消静默返回 null', async () => {
            mockPick.mockResolvedValue([]);
            const picked = await repo.pickImportBytes('character-card');
            expect(picked).toEqual({ok: true, value: null});
        });

        it('单文件：32MB+ 文件在 stat 预检被拦（VFS_SINGLE_FILE_TOO_LARGE），不读字节', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/big.md', name: 'big.md'}]);
            const oversize = 33 * 1024 * 1024;
            mockStat.mockResolvedValue({path: '/cache/import.bin', size: oversize});
            stubPickedRead(FILE_BYTES_BASE64);

            const picked = await repo.pickImportBytes('file');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            expect(AppErrorOps.is(failure, 'VFS_SINGLE_FILE_TOO_LARGE')).toBe(true);
            expect(FormatError.format(failure)).toContain(`${oversize} 字节`);
            expect(mockReadFile).not.toHaveBeenCalled();
        });

        it('单文件：正常读出字节 + 原件名（原件名即落库 relativePath）', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/资料.md', name: '资料.md'}]);
            stubPickedRead(FILE_BYTES_BASE64);
            const picked = await repo.pickImportBytes('file');
            if (!picked.ok) throw picked.error;
            expect(picked.value).toEqual({bytes: FILE_BYTES, fileName: '资料.md'});
        });
    });

    describe('importBytes', () => {
        it('打包成 core 请求：format / targetDir / bytes / fileName / overwriteConfirmed 逐项透传（两段式的字节同源基础）', async () => {
            const bytes = VALID_ZIP_BYTES;
            const firstCall = await repo.importBytes({format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', confirmed: false});
            expect(firstCall).toEqual({ok: true, value: {kind: 'done', written: 1, skipped: 0}});
            expect(mockIoImport).toHaveBeenCalledWith({format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', overwriteConfirmed: false});
            // 用户确认后的二次调用：同一份字节引用 + overwriteConfirmed: true。
            await repo.importBytes({format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', confirmed: true});
            expect(mockIoImport).toHaveBeenLastCalledWith({format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', overwriteConfirmed: true});
        });

        it('core err 原样透传、不 throw', async () => {
            const cardErr = new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: '无法识别为角色卡'});
            mockIoImport.mockResolvedValue({ok: false as const, error: cardErr});
            const imported = await repo.importBytes({format: 'character-card', targetDir: '/', bytes: new Uint8Array(1), fileName: 'card.json', confirmed: true});
            expect(imported.ok).toBe(false);
            if (!imported.ok) {
                expect(imported.error).toBe(cardErr);
            }
        });
    });

    describe('exportBytes（zip）', () => {
        it('io.exportZipArchive 取字节与命名 → 写缓存 base64 → saveDocuments（默认名 = 核心命名链返回）→ unlink 临时文件', async () => {
            const exported = await repo.exportBytes({format: 'zip', path: '/projects/p/workplace'});
            expect(mockIoExportZipArchive).toHaveBeenCalledWith({path: '/projects/p/workplace', fallbackName: 'workspace.zip', assertDepth: 'complete'});
            expect(exported).toEqual({ok: true, value: 'saved'});
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/workplace.zip', expect.any(String), 'base64');
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({
                sourceUris: ['file:///cache/workplace.zip'],
                mimeType: 'application/zip',
                fileName: 'workplace.zip',
                copy: true,
            }));
            expect(mockUnlink).toHaveBeenCalledWith('/cache/workplace.zip');
        });

        it('默认名取子目录末段（与 Desktop 同规则）', async () => {
            await repo.exportBytes({format: 'zip', path: '/a/b'});
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/b.zip', expect.any(String), 'base64');
        });

        it('fileName 覆盖优先于路径推导', async () => {
            await repo.exportBytes({format: 'zip', path: '/a/b', fileName: '技能包.zip'});
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({fileName: '技能包.zip'}));
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/技能包.zip', expect.any(String), 'base64');
        });

        it('根目录（全树）导出回退 workspace.zip（统一路径模型：`/` 无项目归属可解析）', async () => {
            await repo.exportBytes({format: 'zip', path: '/'});
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({fileName: 'workspace.zip'}));
        });

        it('用户取消保存返回 cancelled', async () => {
            mockSaveDocuments.mockRejectedValue({code: 'OPERATION_CANCELED'});
            const exported = await repo.exportBytes({format: 'zip', path: '/'});
            expect(exported).toEqual({ok: true, value: 'cancelled'});
        });

        it('zip 目录路径原样交给 core（R3 起归一在核心 exportZipArchive 内：空白→根、尾斜杠去掉）', async () => {
            await repo.exportBytes({format: 'zip', path: '  '});
            await repo.exportBytes({format: 'zip', path: '/a/b/'});
            expect(mockIoExportZipArchive.mock.calls[0]![0]).toEqual({path: '  ', fallbackName: 'workspace.zip', assertDepth: 'complete'});
            expect(mockIoExportZipArchive.mock.calls[1]![0]).toEqual({path: '/a/b/', fallbackName: 'workspace.zip', assertDepth: 'complete'});
        });

        it('zip 目录路径非法（越过根）：核心 exportZipArchive 回 err、不写盘', async () => {
            mockIoExportZipArchive.mockResolvedValue({ok: false as const, error: new AppError('VFS_INVALID_PATH', {path: '/..', detail: 'ZIP path escapes root'})});
            const exported = await repo.exportBytes({format: 'zip', path: '/..'});
            expect(exported.ok).toBe(false);
            expect(mockWriteFile).not.toHaveBeenCalled();
            expect(mockSaveDocuments).not.toHaveBeenCalled();
        });

        it('io.exportZipArchive err 透传、不写盘', async () => {
            mockIoExportZipArchive.mockResolvedValue({ok: false as const, error: new AppError('VFS_NOT_FOUND', {path: '/missing'})});
            const exported = await repo.exportBytes({format: 'zip', path: '/missing'});
            expect(exported.ok).toBe(false);
            expect(mockWriteFile).not.toHaveBeenCalled();
            expect(mockSaveDocuments).not.toHaveBeenCalled();
        });

        it('io.exportZipArchive reject（非 Result 失败）原样上抛不被吞', async () => {
            mockIoExportZipArchive.mockRejectedValue(Object.assign(new Error('external storage not supported'), {name: 'VfsZipError', code: 'EXTERNAL_NOT_SUPPORTED'}));
            await expect(repo.exportBytes({format: 'zip', path: '/'})).rejects.toThrow('external storage not supported');
        });
    });

    describe('exportBytes（file）', () => {
        const fileBytes = new TextEncoder().encode('正文内容');

        function stubFileExport(): void {
            mockIoExport.mockResolvedValue({ok: true, value: fileBytes});
            mockSaveDocuments.mockResolvedValue([{uri: 'content://saved', name: '资料.md', error: null}]);
        }

        it('字节直写缓存（base64）→ saveDocuments：fileName=basename、MIME 兜底 text/plain', async () => {
            stubFileExport();
            const exported = await repo.exportBytes({format: 'file', path: '/角色/资料.md'});
            expect(mockIoExport).toHaveBeenCalledWith({format: 'file', path: '/角色/资料.md'});
            expect(exported).toEqual({ok: true, value: 'saved'});
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/资料.md', Encoding.bytesToBase64(fileBytes), 'base64');
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({
                sourceUris: ['file:///cache/资料.md'],
                fileName: '资料.md',
                mimeType: 'text/plain',
            }));
        });

        it('io.export err（误传目录 → core 的 TARGET_INVALID）透传、不写盘', async () => {
            mockIoExport.mockResolvedValue({ok: false as const, error: new AppError('VFS_SINGLE_FILE_EXPORT_TARGET_INVALID', {logicalPath: '/角色'})});
            const exported = await repo.exportBytes({format: 'file', path: '/角色'});
            expect(exported.ok).toBe(false);
            const failure = exported.ok ? undefined : exported.error;
            expect(AppErrorOps.is(failure, 'VFS_SINGLE_FILE_EXPORT_TARGET_INVALID')).toBe(true);
            expect(FormatError.format(failure)).toContain('/角色');
            expect(mockWriteFile).not.toHaveBeenCalled();
        });

        it('用户取消保存返回 cancelled', async () => {
            stubFileExport();
            mockSaveDocuments.mockRejectedValue({code: 'OPERATION_CANCELED'});
            const exported = await repo.exportBytes({format: 'file', path: '/角色/资料.md'});
            expect(exported).toEqual({ok: true, value: 'cancelled'});
        });
    });
});
