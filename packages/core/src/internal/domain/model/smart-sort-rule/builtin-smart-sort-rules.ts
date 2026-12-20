/**
 * 内置智能排序规则出厂常量（领域常量，model 层）。
 *
 * 内置规则用固定整数编号（1..N）与 builtin = 1 标识：seed 每次启动
 * `INSERT OR IGNORE`——已存在的行（含被用户禁用/改名的内置规则）原样保留，
 * 不覆盖；因此「禁用某内置规则后重启保持禁用」。delete 对 builtin = 1 拒绝
 * （仅可禁用不可删除）；唯一删除路径是恢复默认。
 *
 * 出厂行常量不是种子逻辑，住 model（先例：BUILTIN_PROVIDER_ROWS 住
 * model/provider）；幂等写入（seed 函数）留 bootstrap/smart-sort-rule/builtin-smart-sort-rules。
 *
 * @module domain/model/smart-sort-rule/builtin-smart-sort-rules
 */

import type { SmartSortCaptureKind } from "@/api/model/smart-sort-rule/smart-sort-rule.js";

/**
 * 内置规则 seed 行（pattern 按 spec 附录 A 定案；description 为描述文字）.
 *
 * nm-style: keep-public — 导出常量的声明类型，撤导出会触发声明发射对私有类型的引用错误。
 */
export interface BuiltinSmartSortRuleSeedRow {
    readonly id: number;
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    readonly captureKind: SmartSortCaptureKind;
    readonly description: string;
    readonly sortOrder: number;
}

/** 序号字符类（附录 A 的 NUM：阿拉伯 + 中文数字大小写，两处捕获组共用）。 */
const NUM_CLASS = "[0-9〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,12}";

/**
 * 内置规则集（D13 后 4→7 条）：sort_order 即默认优先级（小者先试、首命中
 * 负责提取），固定编号 1..7 与出厂排序号一致。
 */
export const BUILTIN_SMART_SORT_RULE_ROWS: readonly BuiltinSmartSortRuleSeedRow[] = [
    {
        id: 1,
        name: "序章/开篇",
        pattern: `^(序章?|楔子|引子|前言|开篇)`,
        flags: "",
        captureKind: "fixed_min",
        description: "序章/楔子/引子等开篇文字，排在所有章节之前",
        sortOrder: 1,
    },
    {
        id: 2,
        name: "终章/收尾",
        pattern: `^(终章|尾声|后记|完结|finale)`,
        flags: "",
        captureKind: "fixed_max",
        description: "终章/尾声/后记等收尾文字，排在所有章节之后",
        sortOrder: 2,
    },
    {
        id: 3,
        name: "番外/外传",
        pattern: `^(番外|外传|if篇?)`,
        flags: "",
        captureKind: "fixed_max",
        description: "番外/外传等衍生内容，排在终章之后",
        sortOrder: 3,
    },
    {
        id: 4,
        name: "中文卷章复合",
        pattern: `第[ \\t]{0,2}(${NUM_CLASS})[ \\t]{0,2}卷[ \\t]*[-—·.、]?[ \\t]*第[ \\t]{0,2}(${NUM_CLASS})[ \\t]{0,2}章`,
        flags: "",
        captureKind: "smart",
        description: "匹配 第X卷…第Y章 复合结构，序号取 [卷,章]",
        sortOrder: 4,
    },
    {
        id: 5,
        name: "中文序号章节",
        pattern: `第[ \\t]{0,2}(${NUM_CLASS})[ \\t]{0,2}(?:章|节|集|部|篇|回|卷)`,
        flags: "",
        captureKind: "smart",
        description: "匹配 第X章/节/集/部/篇/回/卷 形式的标题（X 支持中文与阿拉伯数字）",
        sortOrder: 5,
    },
    {
        id: 6,
        name: "英文章节",
        pattern: `(?:chapter|section|part|episode)[ \\t]*[.．]?[ \\t]*([0-9]{1,6})`,
        flags: "i",
        captureKind: "smart",
        description: "匹配 Chapter/Section/Part/Episode N 英文标题（忽略大小写）",
        sortOrder: 6,
    },
    {
        id: 7,
        name: "数字序号开头",
        pattern: `^[ \\t]*([0-9]{1,6})[ \\t]*(?:[、.．\\-—_]|$)`,
        flags: "",
        captureKind: "smart",
        description: "匹配数字序号开头的文件名，如 001、开端",
        sortOrder: 7,
    },
];
