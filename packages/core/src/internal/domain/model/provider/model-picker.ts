/**
 * 模型选择器行数据形状。
 *
 * @module domain/model/provider/model-picker
 */

/** 模型选择器行：desktop 读 savedModelId/label，mobile 另读 subtitle。 */
export interface ModelPickerRow {
    readonly savedModelId: string;
    readonly label: string;
    /** 同名查重命中 = vendorModelId；关闭态选中插回行 = `ui.provider.disabled_tag` 文案。 */
    readonly subtitle?: string;
}

/** 当前默认模型的展示信息：无论开关与否都解析 label 带回。 */
export interface ModelPickerCurrentDto {
    readonly savedModelId: string;
    readonly label: string;
    readonly enabled: boolean;
}

/** 模型选择器行返回形状：desktop 读 currentId/currentModel、mobile 读 selectedId。 */
export interface ModelPickerRows {
    readonly rows: readonly ModelPickerRow[];
    readonly currentId?: string;
    /** currentId 对应模型查不到（悬空指针）时省略；enabled=false 即「已关闭」。 */
    readonly currentModel?: ModelPickerCurrentDto;
    readonly selectedId?: string;
}
