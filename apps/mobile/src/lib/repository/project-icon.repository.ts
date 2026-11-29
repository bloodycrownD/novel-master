import {Result, AppError} from '@novel-master/core/errors';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';
import {APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX} from '@/storage/app-ui-keys';
import {AppImagePaths} from '@/lib/app-images/app-image-paths';
import {MaterialIcons} from '@/lib/icons/material-icons';
// rn-file-io 是非界面层的文件 IO 基础设施：spec 只禁「重构过的功能引用老目录的界面层」，
// lib/ 尚无对应物之前允许暂用老位置（nm-rn-style §6；placement-rules.test 同口径）。
import {RnFileIo} from '@/services/rn-file-io';

/** 项目图标 = 二选一：Material 图标名或图片引用；两者都没有时界面回退自动 emoji。 */
export type ProjectIconChoice =
    | {kind: 'material'; name: string}
    | {kind: 'image'; uri: string};

function imagePath(projectId: string): string {
    return AppImagePaths.projectIcon(RnFileIo.blobFs().dirs.DocumentDir, projectId);
}

/** 项目图标存储（图片文件 + Material 名 KKV）的唯一读写口；失败走 Result，目录不存在视为没有图标。 */
export const ProjectIconRepository = {
    // nm-style: keep-public — 读取规则住仓储：Material 键优先、名字须在字体里存在、
    // 图片引用带版本后缀（RN Image 按 uri 认缓存）；内联进 service 会让它直接持有 blobFs/stat/KKV。
    /** 二选一读取：Material 键有效 → material；否则图片文件在 → image（带版本后缀）；都没有 → null。 */
    async choiceOf(appUi: AppUiPreferences | null | undefined, projectId: string): Promise<Result<ProjectIconChoice | null, unknown>> {
        if (appUi != null) {
            const material = await appUi.get(APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX + projectId);
            const name = material.ok ? material.value : undefined;
            if (name != null && name !== '' && MaterialIcons.exists(name)) {
                return Result.ok({kind: 'material', name} as const);
            }
        }
        return Result.attemptAsync(async () => {
            const fs = RnFileIo.blobFs();
            const target = imagePath(projectId);
            if (!(await fs.exists(target))) {
                return null;
            }
            // 图标引用 = `file://` 路径 + `?v=<文件修改时间>`：文件名固定，RN Image 只按 uri 认缓存，
            // 不带版本后缀时更换图标后界面上仍是旧图；读不到修改时间就用当前时间（这次不命中缓存，图照样是对的）。
            const version = await Result.attemptAsync(async () => {
                const stat = await fs.stat(target);
                const mtime = (stat as {mtime?: unknown} | undefined)?.mtime;
                return typeof mtime === 'number' ? mtime : Date.now();
            });
            return {kind: 'image', uri: `file://${target}?v=${version.ok ? version.value : Date.now()}`} as const;
        });
    },

    // nm-style: keep-public — 文件 IO 归仓储（spec 硬规则）：manager 不许直接持有 blobFs/mkdir/cp；
    // 覆盖即换图的固定文件名规则也住这里。
    /** 把 sourcePath 的图片复制为该项目的图标（同路径覆盖即删旧图），返回图标文件路径。 */
    async writeImage(projectId: string, sourcePath: string): Promise<Result<string, unknown>> {
        return Result.attemptAsync(async () => {
            const fs = RnFileIo.blobFs();
            const target = imagePath(projectId);
            await fs.mkdir(AppImagePaths.projectIconDir(fs.dirs.DocumentDir));
            await fs.cp(sourcePath, target);
            return target;
        });
    },

    // nm-style: keep-public — KKV 写入归仓储（模块 nm-mobile-ui、键带项目 id、空串即清除），
    // 这些规则不进 manager；appUi 未就绪时返回错误而不是静默丢选择。
    /** 记下项目的 Material 图标名。 */
    async writeMaterial(appUi: AppUiPreferences, projectId: string, name: string): Promise<Result<void, AppError>> {
        try {
            await appUi.set(APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX + projectId, name);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error instanceof AppError ? error : new AppError('INFRA_UNEXPECTED_ERROR', {detail: String(error)}));
        }
    },

    /** 清掉项目的 Material 键；KKV 口没有 delete，写空串即未设置。 */
    async clearMaterial(appUi: AppUiPreferences | null | undefined, projectId: string): Promise<Result<void, AppError>> {
        if (appUi == null) {
            return Result.ok(undefined);
        }
        try {
            await appUi.set(APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX + projectId, '');
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error instanceof AppError ? error : new AppError('INFRA_UNEXPECTED_ERROR', {detail: String(error)}));
        }
    },

    // nm-style: keep-public — KKV 读写归仓储（spec 硬规则）：内联进启动清理会让 manager
    // 直接持有 listKeys 与前缀约定。
    /** 列出存了 Material 图标键的项目 id（键名剥前缀）。 */
    async listMaterialProjectIds(appUi: AppUiPreferences): Promise<Result<string[], unknown>> {
        return Result.attemptAsync(async () => (await appUi.listKeys()).filter(key => key.startsWith(APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX)).map(key => key.slice(APP_UI_KEY_PROJECT_ICON_MATERIAL_PREFIX.length)));
    },

    /** 图标总清除：删图片文件 + 清 Material 键；没有图标时同样成功。 */
    async remove(appUi: AppUiPreferences | null | undefined, projectId: string): Promise<Result<void, unknown>> {
        const cleared = await ProjectIconRepository.clearMaterial(appUi, projectId);
        if (!cleared.ok) return Result.err(cleared.error);
        return Result.attemptAsync(async () => {
            const fs = RnFileIo.blobFs();
            const target = imagePath(projectId);
            if (await fs.exists(target)) {
                await fs.unlink(target);
            }
        });
    },

    /** 列出图标目录下的全部文件名。 */
    async list(): Promise<Result<string[], unknown>> {
        const fs = RnFileIo.blobFs();
        return Result.attemptAsync(async () => (await fs.ls(AppImagePaths.projectIconDir(fs.dirs.DocumentDir))) ?? []);
    },

    // nm-style: keep-public — 文件 IO 归仓储（spec 硬规则）：manager 不许直接碰文件系统，
    // 清临时文件失败吞掉的口径也由仓储统一（测试锁「删不掉不抛」）。
    /** 删掉一个临时文件（如裁剪库的输出）；清不掉不影响已保存的图标，失败吞掉。 */
    async removeTemp(path: string): Promise<void> {
        await Result.attemptAsync(() => RnFileIo.blobFs().unlink(path));
    },
} as const;
