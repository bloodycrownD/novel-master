/**
 * Default smart sort rule parts service（layer-exports-plan §4-85 H1）：编辑器
 * 预览零件的服务单例，方法体一行转调 `domain/component/smart-sort-rule`
 * 零件本体——参数原样、返回原对象、异常通道不变。匹配 / 高亮 / 字面量解析
 * 纯零件成员已改 `@novel-master/core/common` 直接导出，不再占端口成员。
 *
 * @module api/service/smart-sort-rule/impl/smart-sort-parts.service
 */

import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
import type { SmartSortPartsService } from "../port/smart-sort-parts.port.js";

/** 无状态纯规则单例（renderer / 编辑界面直连，无 conn 依赖）。 */
export const SmartSortParts: SmartSortPartsService = {
    compile(rule) {
        return SmartSortRuleCompiler.compile(rule);
    },
    validateDraft(fields, options) {
        return SmartSortRuleCompiler.validateDraft(fields, options);
    },
};
