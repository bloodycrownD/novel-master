/**
 * 内置智能排序规则 seed 行为测试（T-SR2 的 seed 部分 + 附录 A 常量锁）。
 *
 * 覆盖：
 *  1. bootstrap 后七条内置规则种入（固定整数编号 id 1..7 / builtin=1 /
 *     sort_order / flags / captureKind / description，D13 后 4→7）；
 *  2. seed 幂等：INSERT OR IGNORE 不覆盖存量行（禁用+改名后重跑保持原样，
 *     D3「禁用某内置规则后重启保持禁用」）；
 *  3. 用户规则与 seed 隔离（不被覆盖也不被清掉）；
 *  4. 附录 A 常量锁：七条 pattern 均可编译、命中出厂样例文件名且捕获组
 *    提取正确（description 已是描述文字、不再是可命中的样例，常量锁改用
 *    内联样例文本，防 spec 手抄转义漂移）。
 *
 * 自增主键迁移（smart-sort-rule-autoincrement-v1）后 rule_id 字符串键退役：
 * 内置规则以固定整数编号（1..7）+ builtin=1 标识，断言全部按 id 对齐。
 *
 * @module test/bootstrap/smart-sort-rule-seed.test
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  BuiltinSmartSortRules  } from "../../src/internal/bootstrap/smart-sort-rule/builtin-smart-sort-rules.js";
import {  BUILTIN_SMART_SORT_RULE_ROWS  } from "../../src/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";

async function openBootstrappedConn() {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
    await NovelMasterBootstrap.init(conn);
    return conn;
}

type RuleRow = {
    id: number;
    name: string;
    pattern: string;
    flags: string;
    capture_kind: string;
    description: string | null;
    enabled: number;
    sort_order: number;
};

/** 出厂顺序（附录 A / D13 重排 1..7）：固定编号即默认优先级。 */
const BUILTIN_ORDER = [1, 2, 3, 4, 5, 6, 7];

describe("内置智能排序规则 seed", () => {
    it("bootstrap 后七条内置规则按附录 A 种入（D13 重排 1..7、三条 fixed 档在前、英文章节 flags='i'）", async () => {
        const conn = await openBootstrappedConn();
        try {
            const rows = await conn.query<RuleRow>(
                `SELECT id, name, pattern, flags, capture_kind, description, enabled, sort_order
    FROM smart_sort_rule
    WHERE builtin = 1
    ORDER BY sort_order`
            );
            assert.equal(rows.length, 7);
            assert.deepEqual(
                rows.map((r) => Number(r.id)),
                BUILTIN_ORDER
            );
            assert.deepEqual(
                rows.map((r) => Number(r.sort_order)),
                [1, 2, 3, 4, 5, 6, 7]
            );
            // 捕获档位：三条 fixed 档在前、四条 smart 档顺延（D13）。
            assert.deepEqual(
                rows.map((r) => r.capture_kind),
                ["fixed_min", "fixed_max", "fixed_max", "smart", "smart", "smart", "smart"]
            );
            const enChapter = rows.find((r) => Number(r.id) === 6);
            assert.equal(enChapter?.flags, "i");
            for (const row of rows) {
                assert.equal(Number(row.enabled), 1);
                // seed 行内容与常量逐字段一致（不含时间戳）。
                const src = BUILTIN_SMART_SORT_RULE_ROWS.find(
                    (r) => r.id === Number(row.id)
                );
                assert.ok(src != null);
                assert.equal(row.name, src.name);
                assert.equal(row.pattern, src.pattern);
                assert.equal(row.flags, src.flags);
                assert.equal(row.capture_kind, src.captureKind);
                assert.equal(row.description, src.description);
            }
        } finally {
            await conn.close();
        }
    });

    it("seed 幂等：禁用+改名后的内置规则不被覆盖（D3）", async () => {
        const conn = await openBootstrappedConn();
        try {
            await conn.execute(
                `UPDATE smart_sort_rule
    SET enabled = 0, name = '我的改名', updated_at_ms = updated_at_ms + 1
    WHERE id = 5`
            );

            await BuiltinSmartSortRules.seed(conn);

            const row = await conn.query<RuleRow>(
                `SELECT id, name, enabled FROM smart_sort_rule WHERE id = 5`
            );
            assert.equal(Number(row[0]?.enabled), 0, "禁用状态应保持（不覆盖）");
            assert.equal(row[0]?.name, "我的改名", "用户改名应保持（不覆盖）");

            // 行数不膨胀：仍只有七条 builtin。
            const all = await conn.query<{ n: number }>(
                `SELECT COUNT(*) AS n FROM smart_sort_rule WHERE builtin = 1`
            );
            assert.equal(Number(all[0]?.n ?? 0), 7);
        } finally {
            await conn.close();
        }
    });

    it("用户规则与 seed 隔离：seed 重跑不动用户行", async () => {
        const conn = await openBootstrappedConn();
        try {
            await conn.execute(
                `INSERT INTO smart_sort_rule ( name, pattern, flags, capture_kind, description, enabled, sort_order, created_at_ms,
    updated_at_ms )
    VALUES ('我的规则', '^番外([0-9]+)', '', 'smart', '番外说明', 1, 9, 1, 1)`
            );

            await BuiltinSmartSortRules.seed(conn);

            const row = await conn.query<RuleRow>(
                `SELECT id, name, enabled, sort_order FROM smart_sort_rule WHERE name = '我的规则'`
            );
            assert.equal(row.length, 1);
            assert.equal(row[0]?.name, "我的规则");
            assert.equal(Number(row[0]?.sort_order), 9);
        } finally {
            await conn.close();
        }
    });

    it("附录 A 常量锁：七条 pattern 可编译、命中出厂样例、捕获档位正确", () => {
        // description 已是描述文字（fix ④），常量锁改用内联样例文件名；键 = 固定编号。
        const SAMPLE_BY_ID: Record<number, string> = {
            1: "楔子 起源",
            2: "终章 大结局",
            3: "番外一 日常",
            4: "第2卷 第13章",
            5: "第十二章 风起",
            6: "Chapter 12",
            7: "001、开端",
        };
        for (const row of BUILTIN_SMART_SORT_RULE_ROWS) {
            const re = new RegExp(row.pattern, row.flags);
            const sample = SAMPLE_BY_ID[row.id];
            assert.ok(sample != null, `id=${row.id} 缺内联样例`);
            assert.ok(
                re.test(sample),
                `id=${row.id}（${row.name}）应命中样例「${sample}」`
            );
            // description 为描述文字（非空、不含旧示例值）。
            assert.ok(row.description.length > 0);
        }

        // 卷章复合：两捕获组分别提取卷号与章号（阿拉伯数字直取）。
        const vc = BUILTIN_SMART_SORT_RULE_ROWS.find((r) => r.id === 4)!;
        const vcMatch = "第2卷 第13章".match(new RegExp(vc.pattern));
        assert.ok(vcMatch != null);
        assert.equal(vcMatch[1], "2");
        assert.equal(vcMatch[2], "13");

        // 中文序号章节：捕获组为中文数字原文（数值转换是 Step 4 比较器的职责）。
        const zh = BUILTIN_SMART_SORT_RULE_ROWS.find((r) => r.id === 5)!;
        const zhMatch = "第十二章 风起".match(new RegExp(zh.pattern));
        assert.ok(zhMatch != null);
        assert.equal(zhMatch[1], "十二");

        // 英文章节：flags 'i' 支撑小写命中。
        const en = BUILTIN_SMART_SORT_RULE_ROWS.find((r) => r.id === 6)!;
        const enMatch = "chapter 12".match(new RegExp(en.pattern, "i"));
        assert.ok(enMatch != null);
        assert.equal(enMatch[1], "12");

        // 数字序号开头：前导零捕获原文（001、→ '001'，Number() 后为 1）。
        const num = BUILTIN_SMART_SORT_RULE_ROWS.find((r) => r.id === 7)!;
        const numMatch = "001、开端".match(new RegExp(num.pattern));
        assert.ok(numMatch != null);
        assert.equal(numMatch[1], "001");

        // 前置必要性（附录 A 说明 1）：zh-chapter 单独命中「第2卷 第13章」只提卷号。
        const preemption = "第2卷 第13章".match(new RegExp(zh.pattern));
        assert.ok(preemption != null);
        assert.equal(preemption[1], "2");

        // D13：三条固定档规则的档位正确（pattern 含 alternation 分组也无妨：
        // fixed 档忽略捕获组，固定元组优先——T-SS 已锁提取语义）。
        const kindById = new Map(
            BUILTIN_SMART_SORT_RULE_ROWS.map((r) => [r.id, r.captureKind])
        );
        assert.equal(kindById.get(1), "fixed_min");
        assert.equal(kindById.get(2), "fixed_max");
        assert.equal(kindById.get(3), "fixed_max");
        // 四条数字规则显式 smart（行为零变化）。
        for (const id of [4, 5, 6, 7]) {
            assert.equal(kindById.get(id), "smart");
        }
    });
});