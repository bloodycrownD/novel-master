import {Result, AppError} from '@novel-master/core/errors';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';
import ImageCropPicker from 'react-native-image-crop-picker';
import {ProjectIconRepository} from '../repository/project-icon.repository';

export type ProjectIconSetResult =
    | {status: 'saved'; path: string}
    | {status: 'cancelled'};

/**
 * 图标选择的两条路径与总移除：Material 与图片二选一，设一个就要清另一个。
 */
export const ProjectIconManager = {
    // nm-style: keep-public — spec 分层：service 只依赖 manager；Material 与图片互斥的
    // 落库规则（清文件/清 KKV）住在这里，内联进 service 会让它直接编排仓储。
    /** 选 Material 图标：清已有图片文件，再写 Material 键。 */
    async setMaterial(appUi: AppUiPreferences | null | undefined, projectId: string, name: string): Promise<Result<void, unknown>> {
        if (appUi == null) {
            // 先校验再动手：appUi 未就绪时不能把已有图标先删掉。
            return Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: 'appUi 未就绪，无法保存 Material 图标'}));
        }
        const removed = await ProjectIconRepository.remove(appUi, projectId);
        if (!removed.ok) return Result.err(removed.error);
        return ProjectIconRepository.writeMaterial(appUi, projectId, name);
    },

    // nm-style: keep-public — 同 setMaterial：图片路径的「落盘后清 Material 键」规则住 manager。
    /** 选自定义图片：选图 → 裁剪 → 落盘 → 清掉裁剪库临时文件，再清掉 Material 键。 */
    async setImage(appUi: AppUiPreferences | null | undefined, projectId: string): Promise<Result<ProjectIconSetResult, unknown>> {
        const picked = await Result.attemptAsync(() =>
            ImageCropPicker.openPicker({
                mediaType: 'photo',
                cropping: true,
                width: 240,
                height: 240,
                cropperCircleOverlay: false,
                compressImageQuality: 0.9,
            }),
        );
        if (!picked.ok) {
            // 裁剪库以 error.code 标记「用户取消」：取消不是失败，返回 cancelled。
            if ((picked.error as {code?: string} | null)?.code === 'E_PICKER_CANCELLED') {
                return Result.ok({status: 'cancelled'} as const);
            }
            return Result.err(picked.error);
        }
        const image = picked.value;
        const written = await ProjectIconRepository.writeImage(projectId, image.path);
        if (!written.ok) return Result.err(written.error);
        await ProjectIconRepository.removeTemp(image.path);
        const cleared = await ProjectIconRepository.clearMaterial(appUi, projectId);
        if (!cleared.ok) return Result.err(cleared.error);
        return Result.ok({status: 'saved', path: written.value} as const);
    },

    /** 移除图标：图片文件与 Material 键都清，回到自动 emoji。 */
    async remove(appUi: AppUiPreferences | null | undefined, projectId: string): Promise<Result<void, unknown>> {
        return ProjectIconRepository.remove(appUi, projectId);
    },
} as const;
