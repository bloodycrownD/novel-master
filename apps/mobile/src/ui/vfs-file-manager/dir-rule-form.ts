/**
 * 目录规则持久化行 ↔ DirectoryRuleSheet 表单初值的映射（纯函数），与 mobile
 * 的 fillPolicy 归一化同住一处（T-U0：ui/ 不引 services/）。
 */
import {DEFAULT_WORKPLACE_DIR_RULE, type FillPolicy, type SetDirRuleInput, type WorkplaceDirRule} from '@novel-master/core/workplace';

/**
 * Mobile directory-rule fill policy: legacy `full` maps to `hidden` in UI.
 */
export namespace FillPolicyMobile {
    /** Maps deprecated `full` to `hidden`; coalesces unknown values to `hidden`. */
    export function normalize(fillPolicy: FillPolicy | undefined): FillPolicy {
        if (fillPolicy === 'full') {
            return 'hidden';
        }
        if (fillPolicy === 'filename' || fillPolicy === 'header' || fillPolicy === 'hidden') {
            return fillPolicy;
        }
        return 'hidden';
    }
}

/** 目录规则持久化行 ↔ 表单初值的映射；fill-policy-mobile.test.ts 直接 import 断言归一化口径（测试锁名）。 */
export namespace DirRuleForm {
    /** Map persisted directory rule to sheet form input. */
    // nm-style: keep-public — fill-policy-mobile.test.ts 直接 import 断言（fillPolicy 归一化口径），测试锁名
    export function toForm(rule: WorkplaceDirRule): SetDirRuleInput {
        return {
            logicalPath: rule.logicalPath,
            sortField: rule.sortField,
            sortOrder: rule.sortOrder,
            headCount: rule.headCount,
            tailCount: rule.tailCount,
            fillPolicy: FillPolicyMobile.normalize(rule.fillPolicy),
            ruleEnabled: rule.ruleEnabled,
        };
    }

    /** Default form values for new directory creation (Core merge semantics). */
    export function defaults(logicalPath: string) {
        return {
            logicalPath,
            sortField: DEFAULT_WORKPLACE_DIR_RULE.sortField,
            sortOrder: DEFAULT_WORKPLACE_DIR_RULE.sortOrder,
            headCount: DEFAULT_WORKPLACE_DIR_RULE.headCount,
            tailCount: DEFAULT_WORKPLACE_DIR_RULE.tailCount,
            fillPolicy: DEFAULT_WORKPLACE_DIR_RULE.fillPolicy,
            ruleEnabled: true,
        };
    }

    /** 无持久化规则记录时弹窗展示的表单初值（规则关闭，其余字段同 Core 默认）。 */
    export function empty(logicalPath: string) {
        return {
            logicalPath,
            sortField: DEFAULT_WORKPLACE_DIR_RULE.sortField,
            sortOrder: DEFAULT_WORKPLACE_DIR_RULE.sortOrder,
            headCount: DEFAULT_WORKPLACE_DIR_RULE.headCount,
            tailCount: DEFAULT_WORKPLACE_DIR_RULE.tailCount,
            fillPolicy: DEFAULT_WORKPLACE_DIR_RULE.fillPolicy,
            ruleEnabled: false,
        };
    }
}
