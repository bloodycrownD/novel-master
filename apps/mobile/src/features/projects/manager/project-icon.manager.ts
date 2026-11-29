import {Result} from '@novel-master/core/errors';
import ImageCropPicker from 'react-native-image-crop-picker';
import {ProjectIconRepository} from '../repository/project-icon.repository';

export type ProjectIconSetResult =
    | {status: 'saved'; path: string}
    | {status: 'cancelled'};

/** 选图 → 裁剪 → 落盘 → 清掉裁剪库的临时文件；用户取消返回 cancelled，不产生任何文件。 */
export const ProjectIconManager = {
    async set(projectId: string): Promise<Result<ProjectIconSetResult, unknown>> {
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
        const written = await ProjectIconRepository.write(projectId, image.path);
        if (!written.ok) return Result.err(written.error);
        await ProjectIconRepository.removeTemp(image.path);
        return Result.ok({status: 'saved', path: written.value} as const);
    },

    async remove(projectId: string): Promise<Result<void, unknown>> {
        return ProjectIconRepository.remove(projectId);
    },
} as const;
