import {describe, expect, it, jest} from '@jest/globals';

jest.mock('@react-native-documents/picker', () => ({
    isKnownType: jest.fn(() => ({mimeType: 'image/png', uti: 'public.png'})),
    types: {
        images: 'image/*',
        json: 'application/json',
        plainText: 'text/plain',
    },
}));

const mockPickAndReadFileWithMeta = jest.fn(async (_options: unknown) => null);
let mockDocumentIoRow: {knownTypesForExtension: (ext: string) => string[]; pickAndReadFileWithMeta: typeof mockPickAndReadFileWithMeta};

// 角色卡选件已并入 VfsIoDocumentManager（类内取值属性经 Container 取 documentIoRepository 行），
// 不再单独导出：这里只替换容器，经 pickImportBytes('characterCard') 观察传给系统选件的参数。
jest.mock('@/lib/container', () => ({
    Container: {
        get: (name: string) => {
            if (name !== 'documentIoRepository') {
                throw new Error(`unexpected container row: ${name}`);
            }
            return mockDocumentIoRow;
        },
    },
}));

import {isKnownType} from '@react-native-documents/picker';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {VfsIoDocumentManager} from '@/lib/manager/vfs-io-document.manager';

// 扩展名 → MIME 仍走真实 DocumentIo（内部调 isKnownType），只有系统选件被替换。
mockDocumentIoRow = Object.assign(new DocumentIo(), {pickAndReadFileWithMeta: mockPickAndReadFileWithMeta});

function characterCardOptions() {
    const manager = new VfsIoDocumentManager();
    const pending = manager.pickImportBytes('characterCard');
    expect(mockPickAndReadFileWithMeta).toHaveBeenCalledTimes(1);
    const options = mockPickAndReadFileWithMeta.mock.calls[0][0] as {mimeTypes: string[]; assertFileName: (name: string) => void};
    mockPickAndReadFileWithMeta.mockClear();
    return {pending, options};
}

describe('character-card-document-pick', () => {
    it('includes PNG/JSON MIME types and isKnownType results', () => {
        const {options, pending} = characterCardOptions();
        const fromExtensions = ['png', 'json'].flatMap(ext => mockDocumentIoRow.knownTypesForExtension(ext));
        expect(options.mimeTypes).toContain('image/*');
        expect(options.mimeTypes).toContain('application/json');
        expect(options.mimeTypes).toContain('application/octet-stream');
        for (const mimeType of fromExtensions) {
            expect(options.mimeTypes).toContain(mimeType);
        }
        expect(isKnownType).toHaveBeenCalled();
        return pending;
    });

    it('assertCharacterCardFileName accepts .png and .json', () => {
        const {options, pending} = characterCardOptions();
        expect(() => options.assertFileName('card.png')).not.toThrow();
        expect(() => options.assertFileName('card.JSON')).not.toThrow();
        return pending;
    });

    it('assertCharacterCardFileName rejects other names', () => {
        const {options, pending} = characterCardOptions();
        expect(() => options.assertFileName('card.zip')).toThrow(
            expect.objectContaining({key: 'INFRA_VALIDATION_FAILED', message: expect.stringMatching(/\.png/)}),
        );
        expect(() => options.assertFileName('notes.txt')).toThrow(
            expect.objectContaining({key: 'INFRA_VALIDATION_FAILED', message: expect.stringMatching(/\.json/)}),
        );
        return pending;
    });
});
