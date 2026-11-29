import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {MOCK_DIRS} from '../test-utils/react-native-blob-util-mock';

type PickedImage = {
    path: string;
    size: number;
    width: number;
    height: number;
    mime: string;
    modificationDate: string;
};
type PickerError = {code: string; message: string};
const mockPicker = {
    openPicker: jest.fn<() => Promise<PickedImage | PickerError>>(),
};
jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: mockPicker,
    openPicker: mockPicker.openPicker,
}));

const files = new Set<string>();
/** 每个文件的修改时间（毫秒），由 cp 推进；图标引用靠它区分新旧图。 */
const mtimes = new Map<string, number>();
let clock = 1_700_000_000_000;
const documentDir = MOCK_DIRS.DocumentDir;
const iconPath = `${documentDir}/images/project-icon/p1.jpg`;
/** KKV：Material 图标键的真值表（get/set/listKeys 直读）。 */
const kkv = new Map<string, string>();
const mockAppUi = {
    get: jest.fn(async (key: string) => (kkv.has(key) ? {ok: true as const, value: kkv.get(key)!} : {ok: false as const, error: {key: 'KKV_NOT_FOUND'}})),
    set: jest.fn(async (key: string, value: string) => {
        kkv.set(key, value);
    }),
    listKeys: jest.fn(async () => [...kkv.keys()]),
};
const mkdir = jest.fn(async () => undefined);
const cp = jest.fn(async (src: string, dest: string) => {
    files.add(dest);
    mtimes.set(dest, ++clock);
    return true;
});
const unlink = jest.fn(async (p: string) => {
    files.delete(p);
    mtimes.delete(p);
});
const stat = jest.fn(async (p: string) => ({
    mtime: mtimes.get(p) ?? 0,
    size: 1,
}));
const mockFs = {
    dirs: {DocumentDir: documentDir},
    exists: jest.fn(async (p: string) => files.has(p)),
    mkdir,
    cp,
    unlink,
    ls: jest.fn(async () =>
        [...files].map(p => p.slice(p.lastIndexOf('/') + 1)),
    ),
    stat,
};
jest.mock('@/services/rn-file-io', () => ({RnFileIo: {blobFs: () => mockFs}}));

const {
    ProjectIconManager,
} = require('@/lib/manager/project-icon.manager');
const {
    ProjectIconRepository,
} = require('@/lib/repository/project-icon.repository');
const {APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX} = require('@/storage/app-ui-keys');

const materialKey = APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX + 'p1';

const picked = {
    path: '/cache/cropped-1.jpg',
    size: 1000,
    width: 240,
    height: 240,
    mime: 'image/jpeg',
    modificationDate: '',
};

beforeEach(() => {
    files.clear();
    mtimes.clear();
    kkv.clear();
    stat.mockClear();
    mockPicker.openPicker.mockReset();
    mockAppUi.set.mockClear();
    mockAppUi.listKeys.mockClear();
    mkdir.mockClear();
    cp.mockClear();
    unlink.mockClear();
});

describe('ProjectIconRepository', () => {
    it('writeImage 落盘后 choiceOf 给出 image 引用且路径以 .jpg 结尾；remove 后 choiceOf 为 null', async () => {
        const written = await ProjectIconRepository.writeImage(
            'p1',
            '/cache/src.jpg',
        );
        expect(written.ok).toBe(true);
        expect(written.value).toBe(iconPath);
        expect(written.value.endsWith('.jpg')).toBe(true);
        expect(mkdir).toHaveBeenCalledWith(
            `${documentDir}/images/project-icon`,
        );
        expect(cp).toHaveBeenCalledWith('/cache/src.jpg', iconPath);
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).ok).toBe(true);
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value).toEqual({
            kind: 'image',
            uri: `file://${iconPath}?v=${mtimes.get(iconPath)}`,
        });
        expect((await ProjectIconRepository.list()).value).toEqual(['p1.jpg']);
        const removed = await ProjectIconRepository.remove(mockAppUi, 'p1');
        expect(removed.ok).toBe(true);
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value).toBeNull();
        expect((await ProjectIconRepository.list()).value).toEqual([]);
    });

    it('二选一：写了 Material 键后 choiceOf 优先给 material；clearMaterial（空串）后回到 image', async () => {
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        expect(
            (await ProjectIconRepository.writeMaterial(mockAppUi, 'p1', 'target')).ok,
        ).toBe(true);
        expect(await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).toEqual({
            ok: true,
            value: {kind: 'material', name: 'target'},
        });

        expect((await ProjectIconRepository.clearMaterial(mockAppUi, 'p1')).ok).toBe(true);
        expect(await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).toEqual({
            ok: true,
            value: {kind: 'image', uri: `file://${iconPath}?v=${mtimes.get(iconPath)}`},
        });
    });

    it('Material 键存了字体里不存在的名字时按没有图标算，不渲染问号', async () => {
        kkv.set(materialKey, 'playlist-edit-check');
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value).toBeNull();
    });

    it('remove 连图片文件与 Material 键一起清', async () => {
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        await ProjectIconRepository.writeMaterial(mockAppUi, 'p1', 'target');
        await ProjectIconRepository.remove(mockAppUi, 'p1');
        expect(files.has(iconPath)).toBe(false);
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value).toBeNull();
    });

    it('文件不存在时 remove 不调 unlink', async () => {
        expect((await ProjectIconRepository.remove(mockAppUi, 'p1')).ok).toBe(true);
        expect(unlink).not.toHaveBeenCalled();
    });

    it('writeImage 失败时返回错误', async () => {
        cp.mockRejectedValueOnce(new Error('disk full'));
        const written = await ProjectIconRepository.writeImage(
            'p1',
            '/cache/src.jpg',
        );
        expect(written.ok).toBe(false);
    });

    it('listMaterialProjectIds 只列带前缀的键且剥掉前缀', async () => {
        kkv.set(materialKey, 'target');
        kkv.set(APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX + 'p2', 'account');
        kkv.set('theme', 'light');
        expect(await ProjectIconRepository.listMaterialProjectIds(mockAppUi)).toEqual({
            ok: true,
            value: ['p1', 'p2'],
        });
    });
});

describe('ProjectIconRepository.choiceOf 的版本后缀', () => {
    it('没有图标时返回 null', async () => {
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value).toBeNull();
    });

    it('同一项目两次写入后引用不同：路径不变、?v= 跟着文件修改时间走', async () => {
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        const first = (await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value as {kind: 'image'; uri: string};
        await ProjectIconRepository.writeImage('p1', '/cache/src-2.jpg');
        const second = (await ProjectIconRepository.choiceOf(mockAppUi, 'p1'))
            .value as {kind: 'image'; uri: string};
        expect(first.uri).not.toBe(second.uri);
        expect(first.uri.startsWith(`file://${iconPath}?v=`)).toBe(true);
        expect(second.uri).toBe(`file://${iconPath}?v=${mtimes.get(iconPath)}`);
    });

    it('移除后重新设置：引用与移除前不同', async () => {
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        const before = (await ProjectIconRepository.choiceOf(mockAppUi, 'p1'))
            .value as {kind: 'image'; uri: string};
        await ProjectIconRepository.remove(mockAppUi, 'p1');
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        expect((await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value).not.toEqual(before);
    });

    it('读不到修改时间（stat 抛错）时仍给出带数字版本的引用，而不是失败', async () => {
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        stat.mockRejectedValueOnce(new Error('enoent'));
        const choice = (await ProjectIconRepository.choiceOf(mockAppUi, 'p1')).value as {kind: 'image'; uri: string};
        const version = Number(choice.uri.slice(choice.uri.indexOf('?v=') + 3));
        expect(choice.uri.startsWith(`file://${iconPath}?v=`)).toBe(true);
        expect(version).toBeGreaterThan(1_600_000_000_000);
    });
});

describe('ProjectIconRepository.removeTemp', () => {
    it('删掉给定路径的文件；删不掉也不抛', async () => {
        files.add('/cache/tmp.jpg');
        await ProjectIconRepository.removeTemp('/cache/tmp.jpg');
        expect(files.has('/cache/tmp.jpg')).toBe(false);
        unlink.mockRejectedValueOnce(new Error('ebusy'));
        await expect(
            ProjectIconRepository.removeTemp('/cache/tmp.jpg'),
        ).resolves.toBeUndefined();
    });
});

describe('ProjectIconManager.setImage', () => {
    it('设置后文件存在、路径以 .jpg 结尾，裁剪库的临时文件被清掉，Material 键被清', async () => {
        kkv.set(materialKey, 'target');
        mockPicker.openPicker.mockResolvedValue(picked);
        const out = await ProjectIconManager.setImage(mockAppUi, 'p1');
        expect(out.ok).toBe(true);
        expect(out.value).toEqual({status: 'saved', path: iconPath});
        expect(files.has(iconPath)).toBe(true);
        expect(unlink).toHaveBeenCalledWith('/cache/cropped-1.jpg');
        expect(kkv.get(materialKey)).toBe('');
        expect(mockPicker.openPicker).toHaveBeenCalledWith({
            mediaType: 'photo',
            cropping: true,
            width: 240,
            height: 240,
            cropperCircleOverlay: false,
            compressImageQuality: 0.9,
        });
    });

    it('更换后目录里只有一个文件（旧图不残留）', async () => {
        files.add(iconPath);
        mockPicker.openPicker.mockResolvedValue({
            ...picked,
            path: '/cache/cropped-2.jpg',
        });
        await ProjectIconManager.setImage(mockAppUi, 'p1');
        expect((await ProjectIconRepository.list()).value).toEqual(['p1.jpg']);
        expect(cp).toHaveBeenCalledWith('/cache/cropped-2.jpg', iconPath);
        expect(files.has('/cache/cropped-2.jpg')).toBe(false);
    });

    it('用户取消时不产生文件、不写盘', async () => {
        mockPicker.openPicker.mockRejectedValue({
            code: 'E_PICKER_CANCELLED',
            message: 'User cancelled image selection',
        });
        const out = await ProjectIconManager.setImage(mockAppUi, 'p1');
        expect(out.ok).toBe(true);
        expect(out.value).toEqual({status: 'cancelled'});
        expect([...files]).toEqual([]);
        expect(cp).not.toHaveBeenCalled();
        expect(mkdir).not.toHaveBeenCalled();
    });

    it('选图失败（非取消）返回错误而不是 cancelled', async () => {
        mockPicker.openPicker.mockRejectedValue({
            code: 'E_NO_LIBRARY_PERMISSION',
            message: 'denied',
        });
        const out = await ProjectIconManager.setImage(mockAppUi, 'p1');
        expect(out.ok).toBe(false);
        expect([...files]).toEqual([]);
    });
});

describe('ProjectIconManager.setMaterial / remove', () => {
    it('setMaterial 写 Material 键并删掉已有图片文件（二选一）', async () => {
        await ProjectIconRepository.writeImage('p1', '/cache/src.jpg');
        const out = await ProjectIconManager.setMaterial(mockAppUi, 'p1', 'target');
        expect(out.ok).toBe(true);
        expect(kkv.get(materialKey)).toBe('target');
        expect(files.has(iconPath)).toBe(false);
    });

    it('setMaterial 在 appUi 未就绪时返回错误且不动已有图标', async () => {
        files.add(iconPath);
        const out = await ProjectIconManager.setMaterial(null, 'p1', 'target');
        expect(out.ok).toBe(false);
        expect(files.has(iconPath)).toBe(true);
    });

    it('移除后文件与 Material 键都被清', async () => {
        files.add(iconPath);
        kkv.set(materialKey, 'target');
        expect((await ProjectIconManager.remove(mockAppUi, 'p1')).ok).toBe(true);
        expect(files.has(iconPath)).toBe(false);
        expect(kkv.get(materialKey)).toBe('');
    });
});
