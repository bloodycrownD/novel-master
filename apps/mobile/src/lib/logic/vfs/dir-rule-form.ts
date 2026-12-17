/**
 * 目录规则持久化行 ↔ DirectoryRuleSheet 表单初值的映射（纯函数），与 mobile
 * 的 fillPolicy 归一化同住一处（T-U0：ui/ 不引 services/）。
 */
import type {VfsEntryRule} from '@novel-master/core/model/vfs';
import {type FillPolicy} from '@novel-master/core/model/workplace';

/** 目录规则持久化行 ↔ 表单初值的映射；fill-policy-mobile.test.ts 直接 import 断言归一化口径（测试锁名）。 */
export const DirRuleForm = {
    /** Mobile fill policy 归一化：legacy `full` 映射 `hidden`；未知值兜底 `hidden`。 */
    // nm-style: keep-public — fill-policy-mobile.test.ts 直接 import 断言（fillPolicy 归一化口径），测试锁名
    normalizeFillPolicy(fillPolicy: FillPolicy | undefined): FillPolicy {
        if (fillPolicy === 'full') {
            return 'hidden';
        }
        if (fillPolicy === 'filename' || fillPolicy === 'header' || fillPolicy === 'hidden') {
            return fillPolicy;
        }
        return 'hidden';
    },

    /** Map persisted directory rule to sheet form input. */
    // nm-style: keep-public — fill-policy-mobile.test.ts 直接 import 断言（fillPolicy 归一化口径），测试锁名
    toForm(rule: VfsEntryRule): VfsEntryRule {
        return rule.kind === 'directory' ? {...rule, fillPolicy: DirRuleForm.normalizeFillPolicy(rule.fillPolicy)} : rule;
    },
} as const;
