/**
 * 技能 ZIP 导入流程的数据契约（选取结果与表单载荷）。
 * 纯类型：无函数。选取行为见 `@/lib/hooks/skills/use-skill-zip-pick`，
 * 载荷存取见 `@/lib/hooks/skills/skill-import-callback`。
 */
import type {SkillZipInfo} from '@novel-master/core/model/skills';

/** 导入表单载荷：文件名（压缩包卡展示）+ 解析结果（全部文件 + 预填元数据）。 */
export type SkillImportPayload = {
    readonly fileName: string;
    readonly preview: SkillZipInfo;
};

/** 选 zip + 预检这一步的结果：cancelled=用户取消（表单不动）、failed=预检失败（就地展示）。 */
export type SkillZipPick =
    | {readonly kind: 'cancelled'}
    | {readonly kind: 'picked'; readonly payload: SkillImportPayload}
    | {readonly kind: 'failed'; readonly message: string};
