/**
 * 以提交值为准重写 SKILL.md front matter 的 name / description / displayName / status 行
 * （保留其余键与正文），供更新技能信息（改名 / 描述 / 展示名 / 启停）与 ZIP 导入
 * front matter 回写共用。
 *
 * 语义对齐原 desktop / mobile 两份 UI 私有实现（回收为单源）：
 * - 有 front matter 块：逐 key 做行级正则替换（`^key:.*$`），块内缺失
 *   该 key 时追加到块尾；只重写提交了的字段，未提交字段原样保留。
 * - 无 front matter 块：前置补一个只含提交字段的块。
 * - 值一律写 YAML 双引号标量（JSON 字符串即合法 double-quoted scalar），
 *   含冒号 / 引号 / 换行的描述不会破坏解析。
 *
 * 注意：本函数不做解析校验——调用方先过
 * `SkillFrontMatterParser.parse`，invalid 技能跳过重写，避免改名顺手「治好」
 * 无效技能。
 *
 * @module api/model/skills/skill-front-matter.rewriter
 */

import { FrontMatter } from "@/api/common/util/front-matter.js";

/** front matter 重写值：只提交要改的字段，未提交字段不动。 */
export interface SkillFrontMatterValues {
    readonly name?: string;
    readonly description?: string;
    readonly displayName?: string;
    readonly status?: "enabled" | "disabled";
}

export const SkillFrontMatterRewriter = {
    /**
   * 重写 SKILL.md 的 front matter name / description / displayName（保留其余键与正文）。
   *
   * `values` 全部字段缺省时原样返回（防御，调用方不应这样传）。
   */
    rewrite(source: string, values: SkillFrontMatterValues): string {
        const entries: Array<[string, string]> = [];
        if (values.name != null) {
            entries.push(["name", values.name]);
        }
        if (values.description != null) {
            entries.push(["description", values.description]);
        }
        if (values.displayName != null) {
            entries.push(["displayName", values.displayName]);
        }
        if (values.status != null) {
            entries.push(["status", values.status]);
        }
        // nm-style: keep-branch — 提交值为空直接原样返回，属入参防御，主体保持平铺。
        if (entries.length === 0) {
            return source;
        }

        const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
        if (match == null) {
            const fm = entries.map(([key, value]) => FrontMatter.formatField(key, value)).join("\n");
            return `---\n${fm}\n---\n\n${source}`;
        }
        let fm = match[1]!;
        for (const [key, value] of entries) {
            const re = new RegExp(`^${key}:.*$`, "m");
            // replacement 必须用函数形式：字符串形式会展开 $$ / $& / $' / $` 等
            // $ 序列（描述值或保留的原键值行含这些序列时会静默损坏 front matter）
            fm = re.test(fm) ? fm.replace(re, () => FrontMatter.formatField(key, value)) : `${fm}\n${FrontMatter.formatField(key, value)}`;
        }
        // 同上：replacement 里嵌着保留下来的原键值行，函数形式不做 $ 序列展开
        return source.replace(match[0], () => `---\n${fm}\n---\n`);
    },
} as const;
