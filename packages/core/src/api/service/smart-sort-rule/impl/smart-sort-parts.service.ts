/**
 * Default smart sort rule parts service（layer-exports-plan §4-85 H1）：编辑器
 * 预览零件的服务单例，方法体一行转调 `domain/component/smart-sort-rule`
 * 零件本体——参数原样、返回原对象、异常通道不变（对象字面量改类，
 * service-rules §5.1）。
 *
 * @module api/service/smart-sort-rule/impl/smart-sort-parts.service
 */

import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
import type { SmartSortCaptureKind, SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { SmartSortPartsService } from "../port/smart-sort-parts.port.js";

/** 无状态纯规则单例（renderer / 编辑界面直连，无 conn 依赖）。 */
export class DefaultSmartSortPartsService implements SmartSortPartsService {
    compile(rule: SmartSortRule) {
        return SmartSortRuleCompiler.compile(rule);
    }

    validateDraft(fields: { readonly name: string; readonly pattern: string; readonly flags: string; readonly captureKind?: SmartSortCaptureKind }, options?: { ruleId?: string }) {
        return SmartSortRuleCompiler.validateDraft(fields, options);
    }
}

/** 智能排序编辑零件服务单例（双端编辑界面共用同一零件本体）。 */
export const SmartSortParts: SmartSortPartsService = new DefaultSmartSortPartsService();
