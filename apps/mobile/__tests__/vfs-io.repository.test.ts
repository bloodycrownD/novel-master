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
import {AppError, AppErrorOps} from '@novel-master/core/errors';
import {Encoding} from '@novel-master/core/common';
import type {VfsIoService} from '@novel-master/core/vfs';
import {VfsIoRepository} from '@/lib/repository/impl/vfs-io.repository';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/i18n/core';

const mockPick = jest.fn();
const mockKeepLocalCopy = jest.fn();
const mockSaveDocuments = jest.fn();
const mockWriteFile = jest.fn();
const mockReadFile = jest.fn();
const mockExists = jest.fn();
const mockStat = jest.fn();
const mockUnlink = jest.fn();
const mockProjectsGet = jest.fn();
const mockIoImport = jest.fn();
const mockIoExport = jest.fn();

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
    const scope = {kind: 'session', projectId: 'p', sessionId: 's'} as const;
    const io = {import: mockIoImport, export: mockIoExport} as never as VfsIoService;
    const projects = {get: mockProjectsGet};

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
        // 错误通道迁移二期后 projects.get 走 Result（服务侧 `!ok` 即回退 workspace.zip）。
        mockProjectsGet.mockReset().mockResolvedValue({ok: true, value: {id: 'p', name: '我的项目'}});
        mockIoImport.mockResolvedValue({ok: true, value: {kind: 'done', written: 1, skipped: 0}});
        mockIoExport.mockResolvedValue({ok: true, value: VALID_ZIP_BYTES});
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
            const picked = await VfsIoRepository.pickImportBytes('zip');
            if (!picked.ok) throw picked.error;
            expect(mockKeepLocalCopy).toHaveBeenCalledWith(expect.objectContaining({
                files: [{uri: 'content://downloads/x.zip', fileName: 'import.zip'}],
                destination: 'cachesDirectory',
            }));
            expect(mockReadFile).toHaveBeenCalledWith('/cache/import.zip', 'base64');
            // 字面量与 base64 载荷手工维护可能有 ±2 字节漂移，以 base64 真源解码结果为基准。
            expect(picked.value).toEqual({bytes: Encoding.base64ToBytes(VALID_ZIP_BASE64), fileName: 'x.zip'});
        });

        it('zip：截断缺 EOCD 的字节回 Result.err（VFS_ZIP_INVALID_ARCHIVE），预检拦在 core 之前', async () => {
            stubPickedRead(TRUNCATED_ZIP_BASE64);
            const picked = await VfsIoRepository.pickImportBytes('zip');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            expect(AppErrorOps.is(failure, 'VFS_ZIP_INVALID_ARCHIVE')).toBe(true);
            expect(failure?.message).toContain('missing EOCD');
        });

        it('zip：picker 取消静默返回 null，不拷缓存不读字节', async () => {
            mockPick.mockResolvedValue([]);
            const picked = await VfsIoRepository.pickImportBytes('zip');
            expect(picked).toEqual({ok: true, value: null});
            expect(mockKeepLocalCopy).not.toHaveBeenCalled();
        });

        it('角色卡：经 keepLocalCopy 与 blob 读出字节（原件名透传）', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/card.json', name: 'card.json'}]);
            stubPickedRead(CARD_BASE64, 'file:///cache/card.json');
            const picked = await VfsIoRepository.pickImportBytes('character-card');
            if (!picked.ok) throw picked.error;
            expect(mockReadFile).toHaveBeenCalledWith('/cache/card.json', 'base64');
            expect(picked.value).toEqual({bytes: new TextEncoder().encode(CARD_JSON), fileName: 'card.json'});
        });

        it('角色卡：非 png/json 文件名回 Result.err，不触达 core', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/x.zip', name: 'x.zip'}]);
            const picked = await VfsIoRepository.pickImportBytes('character-card');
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

            const picked = await VfsIoRepository.pickImportBytes('character-card');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            expect(AppErrorOps.is(failure, 'VFS_CHARACTER_CARD_TOO_LARGE')).toBe(true);
            expect(mockReadFile).not.toHaveBeenCalled();
        });

        it('角色卡：picker 取消静默返回 null', async () => {
            mockPick.mockResolvedValue([]);
            const picked = await VfsIoRepository.pickImportBytes('character-card');
            expect(picked).toEqual({ok: true, value: null});
        });

        it('单文件：32MB+ 文件在 stat 预检被拦（VFS_SINGLE_FILE_TOO_LARGE），不读字节', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/big.md', name: 'big.md'}]);
            const oversize = 33 * 1024 * 1024;
            mockStat.mockResolvedValue({path: '/cache/import.bin', size: oversize});
            stubPickedRead(FILE_BYTES_BASE64);

            const picked = await VfsIoRepository.pickImportBytes('file');
            expect(picked.ok).toBe(false);
            const failure = picked.ok ? undefined : picked.error;
            expect(AppErrorOps.is(failure, 'VFS_SINGLE_FILE_TOO_LARGE')).toBe(true);
            expect(FormatError.format(failure)).toContain(`${oversize} 字节`);
            expect(mockReadFile).not.toHaveBeenCalled();
        });

        it('单文件：正常读出字节 + 原件名（原件名即落库 relativePath）', async () => {
            mockPick.mockResolvedValue([{uri: 'content://downloads/资料.md', name: '资料.md'}]);
            stubPickedRead(FILE_BYTES_BASE64);
            const picked = await VfsIoRepository.pickImportBytes('file');
            if (!picked.ok) throw picked.error;
            expect(picked.value).toEqual({bytes: FILE_BYTES, fileName: '资料.md'});
        });
    });

    describe('importBytes', () => {
        it('打包成 core 请求：scope / format / targetDir / bytes / fileName / overwriteConfirmed 逐项透传（两段式的字节同源基础）', async () => {
            const bytes = VALID_ZIP_BYTES;
            const firstCall = await VfsIoRepository.importBytes({io, scope, format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', confirmed: false});
            expect(firstCall).toEqual({ok: true, value: {kind: 'done', written: 1, skipped: 0}});
            expect(mockIoImport).toHaveBeenCalledWith(scope, {format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', overwriteConfirmed: false});
            // 用户确认后的二次调用：同一份字节引用 + overwriteConfirmed: true。
            await VfsIoRepository.importBytes({io, scope, format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', confirmed: true});
            expect(mockIoImport).toHaveBeenLastCalledWith(scope, {format: 'zip', targetDir: '/角色', bytes, fileName: 'x.zip', overwriteConfirmed: true});
        });

        it('core err 原样透传、不 throw', async () => {
            const cardErr = new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: '无法识别为角色卡'});
            mockIoImport.mockResolvedValue({ok: false as const, error: cardErr});
            const imported = await VfsIoRepository.importBytes({io, scope, format: 'character-card', targetDir: '/', bytes: new Uint8Array(1), fileName: 'card.json', confirmed: true});
            expect(imported.ok).toBe(false);
            if (!imported.ok) {
                expect(imported.error).toBe(cardErr);
            }
        });
    });

    describe('exportBytes（zip）', () => {
        it('io.export 取字节 → 写缓存 base64 → saveDocuments（默认名 = 项目名.zip）→ unlink 临时文件', async () => {
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/'});
            expect(mockIoExport).toHaveBeenCalledWith(scope, {format: 'zip', path: '/'});
            expect(exported).toEqual({ok: true, value: 'saved'});
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/我的项目.zip', expect.any(String), 'base64');
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({
                sourceUris: ['file:///cache/我的项目.zip'],
                mimeType: 'application/zip',
                fileName: '我的项目.zip',
                copy: true,
            }));
            expect(mockUnlink).toHaveBeenCalledWith('/cache/我的项目.zip');
        });

        it('默认名取子目录末段（与 Desktop 同规则），不依赖项目解析', async () => {
            await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/a/b'});
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/b.zip', expect.any(String), 'base64');
            expect(mockProjectsGet).not.toHaveBeenCalled();
        });

        it('fileName 覆盖优先于路径与项目名推导', async () => {
            await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/a/b', fileName: '技能包.zip'});
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({fileName: '技能包.zip'}));
            expect(mockWriteFile).toHaveBeenCalledWith('/cache/技能包.zip', expect.any(String), 'base64');
        });

        it('根目录导出项目解析失败回退 workspace.zip', async () => {
            mockProjectsGet.mockRejectedValue(new Error('project not found'));
            await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/'});
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({fileName: 'workspace.zip'}));
        });

        it('无 projectId 域的根目录导出回退 workspace.zip', async () => {
            await VfsIoRepository.exportBytes({io, projects, scope: {kind: 'global-meta'} as const, format: 'zip', path: '/'});
            expect(mockProjectsGet).not.toHaveBeenCalled();
            expect(mockSaveDocuments).toHaveBeenCalledWith(expect.objectContaining({fileName: 'workspace.zip'}));
        });

        it('用户取消保存返回 cancelled', async () => {
            mockSaveDocuments.mockRejectedValue({code: 'OPERATION_CANCELED'});
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/'});
            expect(exported).toEqual({ok: true, value: 'cancelled'});
        });

        it('zip 目录路径先归一再交给 core：空白→根、尾斜杠去掉', async () => {
            await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '  '});
            await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/a/b/'});
            expect(mockIoExport.mock.calls[0]![1]).toEqual({format: 'zip', path: '/'});
            expect(mockIoExport.mock.calls[1]![1]).toEqual({format: 'zip', path: '/a/b'});
        });

        it('zip 目录路径非法（越过根）：回 VFS_INVALID_PATH，不触达 core', async () => {
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/..'});
            expect(exported.ok).toBe(false);
            expect(mockIoExport).not.toHaveBeenCalled();
        });

        it('io.export err 透传、不写盘', async () => {
            mockIoExport.mockResolvedValue({ok: false as const, error: new AppError('VFS_NOT_FOUND', {path: '/missing'})});
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/missing'});
            expect(exported.ok).toBe(false);
            expect(mockWriteFile).not.toHaveBeenCalled();
            expect(mockSaveDocuments).not.toHaveBeenCalled();
        });

        it('io.export reject（非 Result 失败）原样上抛不被吞', async () => {
            mockIoExport.mockRejectedValue(Object.assign(new Error('external storage not supported'), {name: 'VfsZipError', code: 'EXTERNAL_NOT_SUPPORTED'}));
            await expect(VfsIoRepository.exportBytes({io, projects, scope, format: 'zip', path: '/'})).rejects.toThrow('external storage not supported');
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
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'file', path: '/角色/资料.md'});
            expect(mockIoExport).toHaveBeenCalledWith(scope, {format: 'file', path: '/角色/资料.md'});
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
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'file', path: '/角色'});
            expect(exported.ok).toBe(false);
            const failure = exported.ok ? undefined : exported.error;
            expect(AppErrorOps.is(failure, 'VFS_SINGLE_FILE_EXPORT_TARGET_INVALID')).toBe(true);
            expect(FormatError.format(failure)).toContain('/角色');
            expect(mockWriteFile).not.toHaveBeenCalled();
        });

        it('用户取消保存返回 cancelled', async () => {
            stubFileExport();
            mockSaveDocuments.mockRejectedValue({code: 'OPERATION_CANCELED'});
            const exported = await VfsIoRepository.exportBytes({io, projects, scope, format: 'file', path: '/角色/资料.md'});
            expect(exported).toEqual({ok: true, value: 'cancelled'});
        });
    });
});
