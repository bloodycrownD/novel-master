import {Result} from '@novel-master/core/errors';
import {AppImagePaths} from '@/lib/app-images/app-image-paths';
// rn-file-io 是非界面层的文件 IO 基础设施：spec 只禁「重构过的功能引用老目录的界面层」，
// lib/ 尚无对应物之前允许暂用老位置（nm-rn-style §6；placement-rules.test 同口径）。
import {RnFileIo} from '@/services/rn-file-io';

/** 项目图标文件的唯一读写口；失败走 Result，目录不存在视为没有图标。 */
export const ProjectIconRepository = {
    // nm-style: keep-public — 文件 IO 归仓储（spec 硬规则）：内联进 service.iconUris 会让
    // service 直接持有 blobFs/stat；图标引用的版本后缀契约由仓储测试锁定。
    /** 有图标返回带版本后缀的引用，没有返回 null；目录不存在同样算没有。 */
    async uriOf(projectId: string): Promise<Result<string | null, unknown>> {
        return Result.attemptAsync(async () => {
            const fs = RnFileIo.blobFs();
            const target = AppImagePaths.projectIcon(fs.dirs.DocumentDir, projectId);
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
            return `file://${target}?v=${version.ok ? version.value : Date.now()}`;
        });
    },

    /** 把 sourcePath 的图片复制为该项目的图标（同路径覆盖即删旧图），返回图标文件路径。 */
    async write(projectId: string, sourcePath: string): Promise<Result<string, unknown>> {
        return Result.attemptAsync(async () => {
            const fs = RnFileIo.blobFs();
            const target = AppImagePaths.projectIcon(fs.dirs.DocumentDir, projectId);
            await fs.mkdir(AppImagePaths.projectIconDir(fs.dirs.DocumentDir));
            await fs.cp(sourcePath, target);
            return target;
        });
    },

    async remove(projectId: string): Promise<Result<void, unknown>> {
        return Result.attemptAsync(async () => {
            const fs = RnFileIo.blobFs();
            const target = AppImagePaths.projectIcon(fs.dirs.DocumentDir, projectId);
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
