import {describe, expect, it} from '@jest/globals';
import {AppImagePaths, APP_IMAGE_EXT, MODEL_INPUT_DIR, MODEL_OUTPUT_DIR, PROJECT_ICON_DIR} from '@/lib/app-images/app-image-paths';

describe('app-image-paths', () => {
    const dir = '/data/app/files';

    it('根目录是 DocumentDir 下的 images', () => {
        expect(AppImagePaths.root(dir)).toBe('/data/app/files/images');
    });

    it('项目图标：固定文件名、.jpg 扩展名，一个项目一个文件', () => {
        expect(AppImagePaths.projectIconDir(dir)).toBe(`/data/app/files/images/${PROJECT_ICON_DIR}`);
        expect(AppImagePaths.projectIcon(dir, 'p1')).toBe('/data/app/files/images/project-icon/p1.jpg');
        expect(AppImagePaths.projectIcon(dir, 'p1')).toBe(AppImagePaths.projectIcon(dir, 'p1'));
        expect(AppImagePaths.projectIcon(dir, 'p2')).not.toBe(AppImagePaths.projectIcon(dir, 'p1'));
    });

    it('模型输入/输出图：按用途分顶层目录、再按项目分目录、按文件 id 命名', () => {
        expect(AppImagePaths.modelInput(dir, 'p1', 'f1')).toBe(`/data/app/files/images/${MODEL_INPUT_DIR}/p1/f1.jpg`);
        expect(AppImagePaths.modelOutput(dir, 'p1', 'f1')).toBe(`/data/app/files/images/${MODEL_OUTPUT_DIR}/p1/f1.jpg`);
        expect(AppImagePaths.modelInput(dir, 'p1', 'f1')).not.toBe(AppImagePaths.modelInput(dir, 'p2', 'f1'));
        expect(AppImagePaths.modelInputDir(dir, 'p1')).toBe(`/data/app/files/images/${MODEL_INPUT_DIR}/p1`);
        expect(AppImagePaths.modelOutputDir(dir, 'p1')).toBe(`/data/app/files/images/${MODEL_OUTPUT_DIR}/p1`);
    });

    it('三种用途的路径互不嵌套，图标路径不会被当成模型图', () => {
        const icon = AppImagePaths.projectIcon(dir, 'p1');
        expect(icon.startsWith(AppImagePaths.modelInputDir(dir, 'p1'))).toBe(false);
        expect(icon.startsWith(AppImagePaths.modelOutputDir(dir, 'p1'))).toBe(false);
        expect(icon.endsWith(APP_IMAGE_EXT)).toBe(true);
    });
});
