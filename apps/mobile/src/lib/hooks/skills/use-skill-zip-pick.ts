/**
 * 选 zip + 预检的前置动作（管理页「导入 ZIP」入口与表单页「压缩包」换文件共用）：
 * vfsIoDocumentManager.pickImportBytes('zip') → skills 服务行 previewSkillZip（R2 预检编排住核心）→ 校验 zip 根带
 * SKILL.md，产出导入表单载荷。
 * 用户取消选择返回 cancelled（表单不动）；预检失败返回 failed（调用方就地展示）。
 */
import {useCallback, useState} from 'react';
import {coreT} from '@/lib/utils/i18n/core';
import {Container} from '@/lib/container';
import type {SkillImportPayload, SkillZipPick} from '@/lib/model/skills/skill-import';

export function useSkillZipPick() {
    const [picking, setPicking] = useState(false);
    const pick = useCallback(async (): Promise<SkillZipPick> => {
        setPicking(true);
        try {
            const picked = await Container.get('vfsIoDocumentManager').pickImportBytes('zip');
            if (!picked.ok) {
                return {kind: 'failed', message: picked.error.message};
            }
            if (picked.value.kind === 'cancelled') {
                return {kind: 'cancelled'};
            }
            const {bytes, fileName} = picked.value.value;
            const preview = await Container.get('skills').service().previewSkillZip(bytes);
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
