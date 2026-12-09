import {describe, expect, it} from '@jest/globals';
import {AppImagePaths, MODEL_INPUT_DIR, MODEL_OUTPUT_DIR, PROJECT_ICON_DIR} from '@/lib/utils/icons/app-image-paths';

describe('app-image-paths', () => {
    const dir = '/data/app/files';

    it('根目录是 DocumentDir 下的 images', () => {
        expect(AppImagePaths.root(dir)).toBe('/data/app/files/images');
    });

    it('图标目录（仅为启动扫尾保留）固定在 images/project-icon', () => {
        expect(AppImagePaths.projectIconDir(dir)).toBe(`/data/app/files/images/${PROJECT_ICON_DIR}`);
    });

    it('模型输入/输出图：按用途分顶层目录、再按项目分目录、按文件 id 命名', () => {
        expect(AppImagePaths.modelInput(dir, 'p1', 'f1')).toBe(`/data/app/files/images/${MODEL_INPUT_DIR}/p1/f1.jpg`);
        expect(AppImagePaths.modelOutput(dir, 'p1', 'f1')).toBe(`/data/app/files/images/${MODEL_OUTPUT_DIR}/p1/f1.jpg`);
        expect(AppImagePaths.modelInput(dir, 'p1', 'f1')).not.toBe(AppImagePaths.modelInput(dir, 'p2', 'f1'));
        expect(AppImagePaths.modelInputDir(dir, 'p1')).toBe(`/data/app/files/images/${MODEL_INPUT_DIR}/p1`);
        expect(AppImagePaths.modelOutputDir(dir, 'p1')).toBe(`/data/app/files/images/${MODEL_OUTPUT_DIR}/p1`);
    });
});
