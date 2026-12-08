/**
 * 技能表单页「导入 ZIP」的载荷存取（模块级单槽）。
 *
 * 「导入 ZIP」入口先选 zip 再进表单页：zip 字节不可序列化、不能进路由参数，
 * 照 `file-editor-saved-callback` 的「push 前写入、挂载时读走」范式，经
 * `CallbackSlot` 传递（表单页换文件重选后也写回这里再走同一条读通道）。
 */
import type {SkillZipPreview} from '@novel-master/core/service/skills';
import {CallbackSlot} from '@/lib/utils/callback-slot';

/** 导入表单载荷：zip 字节（创建时落盘）+ 文件名（压缩包卡展示）+ 预检结果（预填）。 */
export type SkillImportPayload = {
    readonly bytes: Uint8Array;
    readonly fileName: string;
    readonly preview: SkillZipPreview;
};

/** 模块级单槽：入口/表单页每次选完 zip 覆盖写入，表单页挂载读走（读后即清）。 */
export const skillImportSlot = CallbackSlot.create<SkillImportPayload>();
