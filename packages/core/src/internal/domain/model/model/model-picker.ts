/**
 * 模型下拉选项框的一行。
 *
 * @module domain/model/provider/model-picker
 */

export interface ModelPickerRow {
    readonly savedModelId: string;
    readonly label: string;
    /** 这一行不在可选列表里、只是为了显示「当前选中的是它」而补上时的标注（如「已关闭」）。 */
    readonly subtitle?: string;
}
