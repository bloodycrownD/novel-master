/**
 * 技能 ZIP 导入流程的数据契约（选取结果与表单载荷）。
 * 纯类型：无函数。选取行为见 `@/lib/hooks/skills/use-skill-zip-pick`，
 * 载荷存取见 `@/lib/hooks/skills/skill-import-callback`。
 */
import type {SkillZipPreview} from '@novel-master/core/service/skills';

/** 导入表单载荷：zip 字节（创建时落盘）+ 文件名（压缩包卡展示）+ 预检结果（预填）。 */
export type SkillImportPayload = {
    readonly bytes: Uint8Array;
    readonly fileName: string;
    readonly preview: SkillZipPreview;
};

/** 选 zip + 预检这一步的结果：cancelled=用户取消（表单不动）、failed=预检失败（就地展示）。 */
export type SkillZipPick =
    | {readonly kind: 'cancelled'}
    | {readonly kind: 'picked'; readonly payload: SkillImportPayload}
    | {readonly kind: 'failed'; readonly message: string};
