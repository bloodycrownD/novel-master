/**
 * 选 zip + 预检的前置动作（管理页「导入 ZIP」入口与表单页「压缩包」换文件共用）：
 * pickBytes → DefaultSkillDocService.previewZip → 校验 zip 根带 SKILL.md，产出导入表单载荷。
 * 用户取消选择返回 cancelled（表单不动）；预检失败返回 failed（调用方就地展示）。
 */
import {useCallback, useState} from 'react';
import {DefaultSkillDocService} from '@novel-master/core/service/skills';
import {coreT} from '@/lib/infra/i18n/core';
import {FilesService} from '@/lib/service/files/files.service';
import {type SkillImportPayload} from './skill-import-callback';

export type SkillZipPick =
    | {readonly kind: 'cancelled'}
    | {readonly kind: 'picked'; readonly payload: SkillImportPayload}
    | {readonly kind: 'failed'; readonly message: string};

export function useSkillZipPick() {
    const [picking, setPicking] = useState(false);
    const pick = useCallback(async (): Promise<SkillZipPick> => {
        setPicking(true);
        try {
            const picked = await FilesService.pickBytes();
            if (!picked.ok) {
                return {kind: 'failed', message: picked.error.message};
            }
            if (picked.value == null) {
                return {kind: 'cancelled'};
            }
            const {bytes, fileName} = picked.value;
            const preview = DefaultSkillDocService.previewZip(bytes);
            if (!preview.ok) {
                return {kind: 'failed', message: preview.error.message};
            }
            if (preview.value.skillMd == null) {
                return {kind: 'failed', message: coreT({key: 'ui.skills.zip_root_missing'})};
            }
            return {kind: 'picked', payload: {bytes, fileName, preview: preview.value}};
        } catch (err) {
            return {kind: 'failed', message: err instanceof Error ? err.message : String(err)};
        } finally {
            setPicking(false);
        }
    }, []);
    return {picking, pick};
}
