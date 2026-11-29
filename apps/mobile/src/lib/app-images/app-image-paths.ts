/**
 * 应用私有图片的目录规则。全部落在 fs.dirs.DocumentDir 下（app 私有的 files/）：
 *
 *   images/
 *   ├── project-icon/<projectId>.jpg              一个项目一个文件，固定名
 *   ├── model-input/<projectId>/<fileId>.jpg      给模型读的图
 *   └── model-output/<projectId>/<fileId>.jpg     模型生成的图
 *
 * 顶层按用途分目录；图标用固定文件名，换图就是覆盖、移除就是删文件，不需要索引。
 * 纯函数，不碰文件系统。
 */
export const APP_IMAGE_ROOT_DIR = 'images';
export const PROJECT_ICON_DIR = 'project-icon';
export const MODEL_INPUT_DIR = 'model-input';
export const MODEL_OUTPUT_DIR = 'model-output';

/** Android 上裁剪库输出固定是 JPEG，扩展名不能改。 */
export const APP_IMAGE_EXT = '.jpg';

export namespace AppImagePaths {
    export function root(documentDir: string): string {
        return `${documentDir}/${APP_IMAGE_ROOT_DIR}`;
    }

    export function projectIconDir(documentDir: string): string {
        return `${root(documentDir)}/${PROJECT_ICON_DIR}`;
    }

    export function projectIcon(documentDir: string, projectId: string): string {
        return `${projectIconDir(documentDir)}/${projectId}${APP_IMAGE_EXT}`;
    }

    // nm-style: keep-public — spec §四 预留目录（将来给模型读图/收模型产图），生产消费随后续功能接入；
    // 现阶段由单测锁定路径契约，删掉等于撕掉已定的目录规则。
    export function modelInputDir(documentDir: string, projectId: string): string {
        return `${root(documentDir)}/${MODEL_INPUT_DIR}/${projectId}`;
    }

    // nm-style: keep-public — 同 modelInputDir：spec 预留目录规则，测试锁契约。
    export function modelInput(documentDir: string, projectId: string, fileId: string): string {
        return `${modelInputDir(documentDir, projectId)}/${fileId}${APP_IMAGE_EXT}`;
    }

    // nm-style: keep-public — 同 modelInputDir：spec 预留目录规则，测试锁契约。
    export function modelOutputDir(documentDir: string, projectId: string): string {
        return `${root(documentDir)}/${MODEL_OUTPUT_DIR}/${projectId}`;
    }

    // nm-style: keep-public — 同 modelInputDir：spec 预留目录规则，测试锁契约。
    export function modelOutput(documentDir: string, projectId: string, fileId: string): string {
        return `${modelOutputDir(documentDir, projectId)}/${fileId}${APP_IMAGE_EXT}`;
    }
}
