/**
 * YamlDocumentManager（mobile）单测：
 * - importWithDialog 的 MIME 过滤覆盖常见 YAML MIME 与已知扩展名映射；
 * - importWithDialog：用户取消返回 ok、文件名校验失败沿 assertFileName 槽位 throw 中止、
 *   成功时把文本交给 consume 并接力其 Result。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

jest.mock('@react-native-documents/picker', () => ({
    types: {plainText: 'text/plain'},
}));

const mockKnownTypesForExtension = jest.fn((_ext: string) => ['application/yaml']);
const mockExportBytes = jest.fn();
const mockPickAndReadText = jest.fn();
const mockWriteFile = jest.fn();

jest.mock('@/lib/repository/repositories', () => ({
    Repositories: {
        get: () => ({
            documentIo: {knownTypesForExtension: mockKnownTypesForExtension, exportBytes: mockExportBytes, pickAndReadText: mockPickAndReadText},
            fileIo: {blobFs: () => ({writeFile: mockWriteFile})},
        }),
    },
}));

import {Result} from '@novel-master/core/common';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';

beforeEach(() => {
    jest.clearAllMocks();
});

describe('YamlDocumentManager', () => {
    it('includes common YAML MIME types and isKnownType results', async () => {
        mockPickAndReadText.mockResolvedValue(null);
        await YamlDocumentManager.importWithDialog(async () => Result.ok(undefined));
        const types = (mockPickAndReadText.mock.calls[0]![0] as {mimeTypes: string[]}).mimeTypes;
        expect(types).toContain('text/plain');
        expect(types).toContain('application/x-yaml');
        expect(types).toContain('application/octet-stream');
        expect(mockKnownTypesForExtension).toHaveBeenCalledWith('yaml', 0, ['yaml', 'yml']);
        expect(mockKnownTypesForExtension).toHaveBeenCalledWith('yml', 1, ['yaml', 'yml']);
    });

    it('exportWithDialog 走 documentIo.exportBytes，内容经 blob fs 写临时文件', async () => {
        mockExportBytes.mockResolvedValue('saved');
        mockWriteFile.mockResolvedValue(undefined);

        const outcome = await YamlDocumentManager.exportWithDialog('a: 1', 'rules.yaml');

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

        const imported = await YamlDocumentManager.importWithDialog(async () => Result.ok(undefined));

        expect(imported.ok).toBe(true);
    });

    it('importWithDialog rejects non-yaml names（校验失败从 assertFileName 槽位 throw 中止）', async () => {
        mockPickAndReadText.mockImplementation(async (options: {assertFileName?: (name: string) => void}) => {
            options.assertFileName?.('notes.txt');
            return 'a: 1';
        });
        const consume = jest.fn();

        await expect(YamlDocumentManager.importWithDialog(consume)).rejects.toMatchObject({key: 'INFRA_VALIDATION_FAILED'});
        expect(consume).not.toHaveBeenCalled();
    });

    it('importWithDialog：用户取消返回 ok 且不调 consume', async () => {
        mockPickAndReadText.mockResolvedValue(null);
        const consume = jest.fn();

        const imported = await YamlDocumentManager.importWithDialog(consume);

        expect(imported.ok).toBe(true);
        expect(consume).not.toHaveBeenCalled();
    });

    it('importWithDialog：consume 的失败沿 Result.err 原样接力', async () => {
        mockPickAndReadText.mockResolvedValue('a: 1');
        const failure = new Error('bad yaml');
        const consume = jest.fn(async () => Result.err<void, Error>(failure));

        const imported = await YamlDocumentManager.importWithDialog(consume);

        expect(consume).toHaveBeenCalledWith('a: 1');
        expect(!imported.ok && imported.error).toBe(failure);
    });
});
