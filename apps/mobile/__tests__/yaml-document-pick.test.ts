/**
 * YamlDocumentManager（mobile）单测：
 * - importWithDialog 的 MIME 过滤覆盖常见 YAML MIME 与已知扩展名映射；
 * - importWithDialog：用户取消返回 ok、文件名校验失败沿 assertFileName 槽位 throw 中止、
 *   成功时把文本交给 consume 并接力其 Result。
 *
 * 对象装配拍板后管理器改类、依赖改类内取值属性（登记行 documentIoRepository / fileIoRepository，
 * 调用时才查登记表）：测试把字面量假件填进 fake-services 槽位，再 new 管理器。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

jest.mock('@react-native-documents/picker', () => ({
    types: {plainText: 'text/plain'},
}));

const mockKnownTypesForExtension = jest.fn((_ext: string) => ['application/yaml']);
const mockExportBytes = jest.fn<(options: ExportViaPickerOptions) => Promise<'saved' | 'cancelled'>>();
const mockPickAndReadText = jest.fn<(options: PickLocalFileOptions) => Promise<string | null>>();
const mockWriteFile = jest.fn<(path: string, content: string, encoding: string) => Promise<unknown>>();

// 树内实现已切登记表取件：Container.get 接 fake-services 槽（读未填槽即抛，缺哪个一秒定位）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {Result} from '@novel-master/core/common';
import type {DocumentIoPort, ExportViaPickerOptions, PickLocalFileOptions} from '@/lib/repository/document-io/port/document-io.port';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';

fakeServices('documentIoRepository', {knownTypesForExtension: mockKnownTypesForExtension, exportBytes: mockExportBytes, pickAndReadText: mockPickAndReadText} as unknown as DocumentIoPort);
fakeServices('fileIoRepository', {blobFs: () => ({writeFile: mockWriteFile})} as unknown as FileIoPort);

const manager = new YamlDocumentManager();

beforeEach(() => {
    jest.clearAllMocks();
});

describe('YamlDocumentManager', () => {
    it('includes common YAML MIME types and isKnownType results', async () => {
        mockPickAndReadText.mockResolvedValue(null);
        await manager.importWithDialog(async () => Result.ok(undefined));
        const types = (mockPickAndReadText.mock.calls[0]![0] as {mimeTypes: string[]}).mimeTypes;
        expect(types).toContain('text/plain');
        expect(types).toContain('application/x-yaml');
        expect(types).toContain('application/octet-stream');
        // 旧实现把方法引用直塞 flatMap，回调的 (ext, index, array) 三参会漏给假件；
        // 拍板改箭头包一层后只传 ext——这里钉的还是「yaml/yml 两个扩展名都被查询」。
        expect(mockKnownTypesForExtension).toHaveBeenCalledWith('yaml');
        expect(mockKnownTypesForExtension).toHaveBeenCalledWith('yml');
    });

    it('exportWithDialog 走 documentIo.exportBytes，内容经 blob fs 写临时文件', async () => {
        mockExportBytes.mockResolvedValue('saved');
        mockWriteFile.mockResolvedValue(undefined);

        const outcome = await manager.exportWithDialog('a: 1', 'rules.yaml');

        expect(outcome).toBe('saved');
        // write 由 document-io 在写入临时文件时调用：内容与编码原样交给它
        const options = mockExportBytes.mock.calls[0]![0] as {fileName: string; mimeType: string; write: (tmpPath: string) => Promise<void>};
        expect(options.fileName).toBe('rules.yaml');
        expect(options.mimeType).toBe('application/yaml');
        await options.write('tmp://rules.yaml');
        expect(mockWriteFile).toHaveBeenCalledWith('tmp://rules.yaml', 'a: 1', 'utf8');
    });

    it('importWithDialog accepts .yaml and .yml names', async () => {
        mockPickAndReadText.mockImplementation(async (options: {assertFileName?: (name: string) => void}) => {
            options.assertFileName?.('a.agent.yaml');
            options.assertFileName?.('events.config.yml');
            return 'a: 1';
        });

        const imported = await manager.importWithDialog(async () => Result.ok(undefined));

        expect(imported.ok).toBe(true);
    });

    it('importWithDialog rejects non-yaml names（校验失败从 assertFileName 槽位 throw 中止）', async () => {
        mockPickAndReadText.mockImplementation(async (options: {assertFileName?: (name: string) => void}) => {
            options.assertFileName?.('notes.txt');
            return 'a: 1';
        });
        const consume = jest.fn<(yamlText: string) => Promise<Result<void, Error>>>();
        await expect(manager.importWithDialog(consume)).rejects.toMatchObject({key: 'INFRA_VALIDATION_FAILED'});
        expect(consume).not.toHaveBeenCalled();
    });

    it('importWithDialog：用户取消返回 ok 且不调 consume', async () => {
        mockPickAndReadText.mockResolvedValue(null);
        const consume = jest.fn<(yamlText: string) => Promise<Result<void, Error>>>();

        const imported = await manager.importWithDialog(consume);

        expect(imported.ok).toBe(true);
        expect(consume).not.toHaveBeenCalled();
    });

    it('importWithDialog：consume 的失败沿 Result.err 原样接力', async () => {
        mockPickAndReadText.mockResolvedValue('a: 1');
        const failure = new Error('bad yaml');
        const consume = jest.fn<(yamlText: string) => Promise<Result<void, Error>>>(async () => Result.err(failure));

        const imported = await manager.importWithDialog(consume);

        expect(consume).toHaveBeenCalledWith('a: 1');
        expect(!imported.ok && imported.error).toBe(failure);
    });
});
