/**
 * VfsIoDocumentManager 单测（原 VfsIoRepository 的 pickImportBytes / exportBytes
 * 双边形态随手机端导入导出界面侧收尾迁入管理器）：
 * - pickImportBytes 按格式预检（zip 完整性 / 角色卡名与体积 / 单文件体积）与取消走
 *   Cancelled Outcome；
 * - saveExportBytes 的另存为落盘、MIME 兜底与取消走 Cancelled Outcome。
 * 核心 VfsImportOutcome / VfsIoService 薄转发与 core needs-confirm 协议由 core 侧
 * 测试与 hooks 测试覆盖；旧的 importBytes / exportBytes 打包口已退役（hooks 直接经
 * vfsIoService 调核心端口）。
 */
import {AppError, AppErrorOps, Cancelled, Completed, Encoding} from '@novel-master/core/common';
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

// 树内实现已切登记表取件：Container.get 接 fake-services 槽（documentIoRepository / fileIoRepository
// 两个槽装真实例——它们各自直接吃下方 jest.mock 的 RN 模块，行为与旧模块级依赖一致）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';
import {VfsIoDocumentManager} from '@/lib/manager/vfs-io-document.manager';

/** 被测 manager：两个系统文件仓储槽装真实例后 new。 */
fakeServices('documentIoRepository', new DocumentIo());
fakeServices('fileIoRepository', new RnFileIo());
const repo = new VfsIoDocumentManager();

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

describe('VfsIoDocumentManager', () => {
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
        mockSaveDocuments.mockResolvedValue([{uri: 'content://saved', name: 'x', error: null}]);
        mockWriteFile.mockResolvedValue(undefined);
        mockStat.mockResolvedValue({path: '/cache/import.bin', size: 5});
        mockUnlink.mockResolvedValue(undefined);
        mockPick.mockResolvedValue([{uri: 'content://downloads/x', name: 'x'}]);
        stubPickedRead(VALID_ZIP_BASE64, 'file:///cache/import.zip');
    });

    describe('pickImportBytes', () => {
        it('zip：经 keepLocalCopy 与 blob 读出字节，返回 Completed 字节 + 原件名', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/x.zip', name: 'x.zip'}]);
            const picked = await repo.pickImportBytes('zip');
            if (!picked.ok) throw picked.error;
            expect(mockKeepLocalCopy).toHaveBeenCalledWith(expect.objectContaining({
                files: [{uri: 'content://downloads/x.zip', fileName: 'import.zip'}],
                destination: 'cachesDirectory',
            }));
            expect(mockReadFile).toHaveBeenCalledWith('/cache/import.zip', 'base64');
            expect(picked.value).toEqual(new Completed({bytes: Encoding.base64ToBytes(VALID_ZIP_BASE64), fileName: 'x.zip'}));
        });

        it('zip：截断缺 EOCD 的字节 pick 不再预检（bytes 原样返回，错误码 VFS_ZIP_INVALID_ARCHIVE 由 core 测试锁）', async () => {
            stubPickedRead(TRUNCATED_ZIP_BASE64);
            const picked = await repo.pickImportBytes('zip');
            if (!picked.ok) throw picked.error;
            expect(picked.value).toEqual(new Completed({bytes: Encoding.base64ToBytes(TRUNCATED_ZIP_BASE64), fileName: 'x'}));
        });

        it('zip：picker 取消静默返回 Cancelled，不拷缓存不读字节', async () => {
            mockPick.mockResolvedValue([]);
            const picked = await repo.pickImportBytes('zip');
            expect(picked).toEqual({ok: true, value: new Cancelled('user-stop')});
            expect(mockKeepLocalCopy).not.toHaveBeenCalled();
        });

        it('角色卡：经 keepLocalCopy 与 blob 读出字节（原件名透传）', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/card.json', name: 'card.json'}]);
            stubPickedRead(CARD_BASE64, 'file:///cache/card.json');
            const picked = await repo.pickImportBytes('characterCard');
            if (!picked.ok) throw picked.error;
            expect(mockReadFile).toHaveBeenCalledWith('/cache/card.json', 'base64');
            expect(picked.value).toEqual(new Completed({bytes: new TextEncoder().encode(CARD_JSON), fileName: 'card.json'}));
        });

        it('角色卡：非 png/json 文件名回 Result.err，不触达核心', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/x.zip', name: 'x.zip'}]);
            const picked = await repo.pickImportBytes('characterCard');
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

            const picked = await repo.pickImportBytes('characterCard');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            expect(AppErrorOps.is(failure, 'VFS_CHARACTER_CARD_TOO_LARGE')).toBe(true);
            expect(mockReadFile).not.toHaveBeenCalled();
        });

        it('角色卡：picker 取消静默返回 Cancelled', async () => {
            mockPick.mockResolvedValue([]);
            const picked = await repo.pickImportBytes('characterCard');
            expect(picked).toEqual({ok: true, value: new Cancelled('user-stop')});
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
            expect(picked.value).toEqual(new Completed({bytes: FILE_BYTES, fileName: '资料.md'}));
        });
    });

    describe('saveExportBytes（zip）', () => {
        it('写缓存 base64 → saveDocuments（zip 专用 MIME）→ 返回 Completed → unlink 临时文件', async () => {
            const saved = await repo.saveExportBytes(VALID_ZIP_BYTES, 'workplace.zip');
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/workplace.zip', Encoding.bytesToBase64(VALID_ZIP_BYTES), 'base64');
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({
                sourceUris: ['file:///cache/workplace.zip'],
                mimeType: 'application/zip',
                fileName: 'workplace.zip',
                copy: true,
            }));
            expect(mockUnlink).toHaveBeenCalledWith('/cache/workplace.zip');
            if (!saved.ok) throw saved.error;
            expect(saved.value).toEqual(new Completed(undefined));
        });

        it('显式传入的 fileName 作为临时文件与 saveDocuments 名', async () => {
            await repo.saveExportBytes(VALID_ZIP_BYTES, '技能包.zip');
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({fileName: '技能包.zip'}));
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/技能包.zip', expect.any(String), 'base64');
        });

        it('用户取消保存返回 Cancelled，临时文件仍清理', async () => {
            mockSaveDocuments.mockRejectedValue({code: 'OPERATION_CANCELED'});
            const saved = await repo.saveExportBytes(VALID_ZIP_BYTES, 'workspace.zip');
            expect(saved).toEqual({ok: true, value: new Cancelled('user-stop')});
            expect(mockUnlink).toHaveBeenCalledWith('/cache/workspace.zip');
        });
    });

    describe('saveExportBytes（file）', () => {
        const fileBytes = new TextEncoder().encode('正文内容');

        it('字节直写缓存（base64）→ saveDocuments：fileName=传入名、未知扩展名 MIME 兜底 text/plain', async () => {
            mockSaveDocuments.mockResolvedValue([{uri: 'content://saved', name: '资料.md', error: null}]);
            const saved = await repo.saveExportBytes(fileBytes, '资料.md');
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/资料.md', Encoding.bytesToBase64(fileBytes), 'base64');
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({
                sourceUris: ['file:///cache/资料.md'],
                fileName: '资料.md',
                mimeType: 'text/plain',
            }));
            if (!saved.ok) throw saved.error;
            expect(saved.value).toEqual(new Completed(undefined));
        });

        it('用户取消保存返回 Cancelled', async () => {
            mockSaveDocuments.mockRejectedValue({code: 'OPERATION_CANCELED'});
            const saved = await repo.saveExportBytes(fileBytes, '资料.md');
            expect(saved).toEqual({ok: true, value: new Cancelled('user-stop')});
        });
    });
});
