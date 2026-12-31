/**
 * Agent Prompt 布局域形态归一化（strip 旧 worktree 块、保留 workplace string）。
 *
 * @module api/model/agent/normalize-agent-prompt-layout
 */

import { assert } from "@/api/common/util/assert.js";
import type { PersistTextPromptBlock } from "@/api/model/prompt/agent-prompt-layout.js";
import { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";

export const AgentPromptLayoutNormalize = {
    /**
   * 从 wire persist map 丢弃 `type:worktree` 条目（**不**据此设 workplace）。
   */
    stripLegacyWorktreeBlocksFromPersistMap(persist: Record<string, unknown>): Record<string, unknown> {
        const filtered: Record<string, unknown> = {};
        for (const [name, item] of Object.entries(persist)) {
            if (item != null && typeof item === "object" && !Array.isArray(item) && (item as { type?: unknown }).type === "worktree") {
                continue;
            }
            filtered[name] = item;
        }
        return filtered;
    },

    /**
   * 运行期穷举断言：normalize 是否逐字段保值。
   *
   * **为什么不按「与实际 spread 集合对账」的字面写法实现**：运行期导不出「实际 spread 集合」，
   * 把同一份键表再抄一遍进断言体会让断言恒真——删任一 spread 也不红，正撞牙齿判据①的事故原型。
   * 故改用**哨兵值驱动**：逐键塞入 {@link NORMALIZE_FIELD_SENTINELS}，跑 normalize，断言哨兵被原样回吐。
   * ⇒ 删任一 spread ⇒ 该字段的哨兵回不来 ⇒ 抛错；
   * ⇒ 新增第 8 个字段只要进了 {@link NORMALIZED_OPTIONAL_FIELDS} 与哨兵表，就自动进入断言面，**不必改测试**。
   *
   * 供测试与生产双用；失败即抛 `Error`（不 exit），由调用方决定怎么报。
   *
   * nm-style: keep-public — 哨兵值驱动的字段覆盖不变量断言（删任一条件 spread 即红）依赖本模块私有的 NORMALIZE_FIELD_SENTINELS / NORMALIZED_OPTIONAL_FIELDS 键表，离开这里无法实现；exhaustive 测试经它钉 normalize 的逐字段保值不变量。
   */
    assertNormalizeCoversAllFields(): void {
        const normalized = AgentPromptLayoutNormalize.normalizeDomain({
            ...NORMALIZE_FIELD_SENTINELS,
            persist: [],
            dynamic: [],
        });
        const missed: NormalizedOptionalField[] = [];
        for (const field of Object.keys(NORMALIZED_OPTIONAL_FIELDS) as NormalizedOptionalField[]) {
            // ⚠️ 用 !== 而非 in：某字段被「写了但值不对」同样要红。
            if (normalized[field] !== NORMALIZE_FIELD_SENTINELS[field]) {
                missed.push(field);
            }
        }
        assert(missed.length === 0, `[invariant] AgentPromptLayoutNormalize.normalizeDomain 白名单漏字段：${missed.join("、")}。` + `NORMALIZED_OPTIONAL_FIELDS 声明了这些字段，但 normalize 没有原样回吐哨兵值 —— ` + `多半是对应的条件 spread 被删了，或分支条件写反。`);
    },

    /**
   * 域 layout 归一化：persist 仅 text；保留非空 `workplace` string（勿压成 boolean）；丢弃旧 worktree 块。
   *
   * ⚠️ 本函数的返回对象由**显式白名单逐字段重建**，因此白名单必须覆盖
   * {@link AgentPromptLayout} 的全部可选标量字段（`persist` / `dynamic` 两个必填数组除外）。
   * 新增字段时必须同步：① 本白名单；② `test/prompt/normalize-agent-prompt-layout.test.ts`
   * 的「全字段白名单往返」用例夹具；③ 本文件上方 {@link NORMALIZED_OPTIONAL_FIELDS} 的
   * 编译期穷举守卫与 {@link AgentPromptLayoutNormalize.assertNormalizeCoversAllFields} 的运行期断言。
   * 前两者漏了就静默丢字段，三者缺一不可。
   * 可选字符串字段一律「trim 后非空才保留」；`persist` / `dynamic` 有块就拼、为空不拼。
   */
    normalizeDomain(layout: AgentPromptLayout): AgentPromptLayout {
        const persist = layout.persist.filter((block): block is PersistTextPromptBlock => (block as { type?: string }).type === "text");
        return {
            ...(layout.system != null && layout.system.trim() !== "" ? { system: layout.system } : {}),
            ...(layout.workplace === true ? { workplace: true } : {}),
            ...(typeof layout.customAttach === "string" && layout.customAttach.trim().length > 0 ? { customAttach: layout.customAttach } : {}),
            persist,
            dynamic: [...layout.dynamic],
        };
    },
} as const;

/**
 * normalize 覆盖的**可选字段全集**（`persist` / `dynamic` 两个必填数组除外）。
 *
 * 本常量是「白名单完整性」的唯一事实源。双向锁：
 * - 给 {@link AgentPromptLayout} 新增可选字段而忘了加进这里 ⇒ `Record` 缺键 ⇒ **编译红**；
 * - 往这里加一个模型上已不存在的字段 ⇒ excess property ⇒ **编译红**。
 *
 * 之所以要这道锁：`AgentPromptLayoutNormalize.normalizeDomain` 靠一串条件 spread 逐字段重建返回对象，
 * 漏一条 spread **既不编译报错也不测试红**，只是静默丢字段。该病已连续发作两次
 * （`customAttach`、后是 `skillsPrefix`）。
 *
 * ⚠️ 值全写 `null`：本表只表达「键集合」，不表达取值；取值由 {@link NORMALIZE_FIELD_SENTINELS} 负责。
 */
export const NORMALIZED_OPTIONAL_FIELDS = {
    system: null,
    workplace: null,
    customAttach: null,
} satisfies Record<Exclude<keyof AgentPromptLayout, "persist" | "dynamic">, null>;

/** {@link NORMALIZED_OPTIONAL_FIELDS} 的键类型（编译期与上面那张表同源，不会漂移）。 */
export type NormalizedOptionalField = keyof typeof NORMALIZED_OPTIONAL_FIELDS;

/**
 * 每个可选字段的**非省略形态哨兵值**。
 *
 * 哨兵逐个选在「normalize 必须保留」的那一侧：字符串字段取非空且 trim 后非空的值。
 * ⚠️ 两张表是**分开的**（一张只管键、一张只管值），所以测试里有一条断言专查它们键集是否一致。
 */
export const NORMALIZE_FIELD_SENTINELS = {
    system: "__sentinel__system",
    workplace: true,
    customAttach: "__sentinel__customAttach",
} satisfies Record<NormalizedOptionalField, Exclude<AgentPromptLayout[NormalizedOptionalField], undefined>>;
