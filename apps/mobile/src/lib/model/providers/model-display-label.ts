/**
 * 模型行展示文案的数据契约（resolve 结果形状）。
 * 纯类型：无函数。解析行为见 `@/lib/logic/providers/model-display-label`。
 */

/** 模型 label 解析结果：exists=false 时 label 是占位文案「模型不存在」。 */
export interface ModelDisplayLabelResult {
    readonly label: string;
    /** 模型是否可用（存在且启用）。 */
    readonly exists: boolean;
}
