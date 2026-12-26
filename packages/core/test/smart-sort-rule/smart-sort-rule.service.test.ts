import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  beforeEach, describe, it  } from "node:test";
import {  AppErrorOps  } from "@/api/common/errors/app-error.js";
import {  BuiltinSmartSortRules  } from "@/internal/bootstrap/smart-sort-rule/builtin-smart-sort-rules.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/**
 * 新 API 重写说明（自增主键 + Params 化 CRUD 之后）：
 *  - listRules/createRule/updateRule/deleteRule/moveRule/setEnabled(Batch)/
 *    reorderRules/exportRules/importRules 已退役；现行为 queryByParams /
 *    insert / updateByParams / deleteByParams / setEnabledByParams /
 *    reorderByIds / resetDefaults（见 port 文档块）。
 *  - 规则主键为数据库发号的整数编号 id；内置规则固定 1..7（D13 出厂顺序：
 *    楔子=1 / 终章=2 / 番外=3 / 卷章=4 / 中文章节=5 / 英文章节=6 / 数字=7）。
 *  - 触及内容字段（pattern/flags/captureKind 任一）的更新必须给全
 *    name/pattern/flags/captureKind 并整体校验（manager 语义）。
 *  - resetDefaults 语义变更：清全表（含用户规则）并重种出厂内置规则，
 *    旧「只删 builtin-% 重灌、用户规则不动」的意图随 redesign 退役。
 *  - T-SR3 导出/导入三条用例随 YAML bundle 通道整体移除退役
 *    （commit 7bcf7c3b4 删 SmartSortRuleIo/exportRules/importRules，
 *    test/bootstrap/storage-failure-bypass.test.ts 同因删除）。
 *  - 旧「reorderRules 拒绝部分/重复 id 列表」用例随覆盖校验移除退役：
 *    reorderByIds 不再校验覆盖（零事务性质由
 *    smart-sort-rule-transaction.test.ts 的 T-SRTX3/9 锁定）。
 */

/** bootstrap seed 后的内置规则整数编号（sort_order 1..7，spec 附录 A + D13）。 */
const BUILTIN_IDS = [1, 2, 3, 4, 5, 6, 7];

/** 共享库用例隔离：恢复出厂（清全表 + 重种内置）。 */
beforeEach(async () => {
    const ctx = getNovelMasterTestContext();
    const svc = freshCore(ctx.conn).get("smartSortRuleService");
    unwrap(await svc.resetDefaults());
});

function sortOrdersAreConsecutiveFromOne(rules: readonly { sortOrder: number }[]): boolean {
    return rules.every((r, i) => r.sortOrder === i + 1);
}

describe("T-SR1: SmartSortRuleService CRUD/reorder", () => {
    it("insert 追加到下一个排序号；queryByParams 首条为内置 seed（编号 1）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        const created = unwrap(await svc.insert({
            name: "我的规则",
            pattern: "第([0-9]+)话",
            description: "匹配 第X话 序号",
        }));
        assert.equal(typeof created.id, "number", "主键为数据库发号的整数编号");
        assert.equal(created.flags, "");
        assert.equal(created.enabled, true);
        const rules = unwrap(await svc.queryByParams({}));
        assert.equal(rules.length, BUILTIN_IDS.length + 1);
        assert.equal(rules[0]!.id, 1, "首条 = 出厂楔子（编号 1）");
        assert.equal(rules.at(-1)!.id, created.id);
        assert.ok(sortOrdersAreConsecutiveFromOne(rules), `sort_order 应连续 1..N，实际 ${rules.map((r) => r.sortOrder).join(",")}`);
    });

    it("updateByParams 合并补丁并校验合并草稿：只改传了的列，触及内容须给全字段", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        const created = unwrap(await svc.insert({
            name: "a",
            pattern: "第([0-9]+)话",
        }));
        unwrap(await svc.updateByParams({ ids: [created.id], name: "b", enabled: false }));
        const patched = unwrap(await svc.queryByParams({ id: created.id }));
        assert.equal(patched[0]!.name, "b");
        assert.equal(patched[0]!.enabled, false);
        assert.equal(patched[0]!.pattern, "第([0-9]+)话", "未传的列不被清空");
        await rejectsErr(
            () => svc.updateByParams({ ids: [created.id], pattern: "第[0-9]+话" }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_ARGUMENT")
        );
    });

    it("reorderByIds 整表重排（置顶/下移/插定位/全反转）保持 sort_order 连续 1..N", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        const a = unwrap(await svc.insert({ name: "a", pattern: "(\\d+)" }));
        const b = unwrap(await svc.insert({ name: "b", pattern: "(\\d+)" }));
        const c = unwrap(await svc.insert({ name: "c", pattern: "(\\d+)" }));

        // c 置顶：[c, 内置 1..7, a, b]。
        unwrap(await svc.reorderByIds([c.id, ...BUILTIN_IDS, a.id, b.id]));
        let rules = unwrap(await svc.queryByParams({}));
        assert.deepEqual(
            rules.map((r) => r.id),
            [c.id, ...BUILTIN_IDS, a.id, b.id]
        );
        assert.ok(sortOrdersAreConsecutiveFromOne(rules));

        // c 下移一位：与紧随者（内置楔子）交换。
        unwrap(await svc.reorderByIds([BUILTIN_IDS[0], c.id, ...BUILTIN_IDS.slice(1), a.id, b.id]));
        rules = unwrap(await svc.queryByParams({}));
        assert.equal(rules[0]!.id, BUILTIN_IDS[0]);
        assert.equal(rules[1]!.id, c.id);

        // a 插到定位 1（index 语义）：整表按给定顺序重写。
        const ordered = unwrap(await svc.queryByParams({})).map((r) => r.id);
        const withoutA = ordered.filter((id) => id !== a.id);
        unwrap(await svc.reorderByIds([withoutA[0], a.id, ...withoutA.slice(1)]));
        rules = unwrap(await svc.queryByParams({}));
        assert.equal(rules[1]!.id, a.id);
        assert.ok(sortOrdersAreConsecutiveFromOne(rules));

        // 全表反转。
        const allIds = unwrap(await svc.queryByParams({})).map((r) => r.id);
        unwrap(await svc.reorderByIds([...allIds].reverse()));
        rules = unwrap(await svc.queryByParams({}));
        assert.deepEqual(
            rules.map((r) => r.id),
            [...allIds].reverse()
        );
        assert.ok(sortOrdersAreConsecutiveFromOne(rules));
    });

    it("deleteByParams 拒绝内置编号（D3）；混入内置时整批拒绝（半删防护）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        await rejectsErr(
            () => svc.deleteByParams({ ids: [5] }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_BUILTIN_PROTECTED")
        );
        const mine = unwrap(await svc.insert({ name: "m", pattern: "(\\d+)" }));
        await rejectsErr(
            () => svc.deleteByParams({ ids: [mine.id, 7] }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_BUILTIN_PROTECTED")
        );
        // 整体拒绝：用户规则也不应被删（半删防护）
        assert.ok(unwrap(await svc.queryByParams({ ids: [mine.id] })).some((r) => r.id === mine.id));
        unwrap(await svc.deleteByParams({ ids: [mine.id] }));
        assert.equal((unwrap(await svc.queryByParams({ ids: [mine.id] }))).length, 0);
    });

    it("setEnabledByParams 只翻启用态、不碰顺序号", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        const a = unwrap(await svc.insert({ name: "a", pattern: "(\\d+)" }));
        const b = unwrap(await svc.insert({ name: "b", pattern: "(\\d+)" }));
        const orderBefore = new Map(
            unwrap(await svc.queryByParams({})).map((r) => [r.id, r.sortOrder])
        );
        unwrap(await svc.setEnabledByParams({ ids: [a.id, b.id], enabled: false }));
        const disabled = unwrap(await svc.queryByParams({ enabled: true }));
        assert.ok(!disabled.some((r) => r.id === a.id));
        assert.ok(!disabled.some((r) => r.id === b.id));
        unwrap(await svc.setEnabledByParams({ ids: [a.id], enabled: true }));
        const enabled = unwrap(await svc.queryByParams({ enabled: true }));
        assert.ok(enabled.some((r) => r.id === a.id));
        // 顺序号未被启停改动。
        for (const r of unwrap(await svc.queryByParams({}))) {
            assert.equal(r.sortOrder, orderBefore.get(r.id), `规则 ${r.id} 顺序号不应被启停改动`);
        }
    });

    it("D13：insert 携带 captureKind 且 round-trip 无损（缺省 smart；非法档位被 DDL CHECK 拒）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        const fixed = unwrap(await svc.insert({
            name: "序章类",
            pattern: "^(序章?|楔子)",
            captureKind: "fixed_min",
        }));
        assert.equal(fixed.captureKind, "fixed_min");
        const smart = unwrap(await svc.insert({ name: "数字", pattern: "(\\d+)" }));
        assert.equal(smart.captureKind, "smart", "缺省 smart");
        // 内容修改须给全字段（manager 语义）。
        unwrap(await svc.updateByParams({
            ids: [smart.id],
            name: "数字",
            pattern: "(\\d+)",
            flags: "",
            captureKind: "fixed_max",
        }));
        const patched = unwrap(await svc.queryByParams({ id: smart.id }));
        assert.equal(patched[0]!.captureKind, "fixed_max");
        // 非法档位被 DDL CHECK 拒（capture_kind IN ('smart','fixed_min','fixed_max')）。
        await rejectsErr(
            () =>
                svc.insert({
                    name: "bad",
                    pattern: "(\\d+)",
                    captureKind: "bogus" as unknown as "smart",
                })
        );
    });
});

describe("T-SR2: resetDefaults 与 seed 幂等", () => {
    it("resetDefaults 清全表重种：用户规则被清、内置恢复出厂序与启用态", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        const mine = unwrap(await svc.insert({ name: "mine", pattern: "(\\d+)" }));
        // 禁用内置 + 给用户规则置顶，验证 resetDefaults 的清表语义。
        unwrap(await svc.setEnabledByParams({ ids: [5], enabled: false }));
        unwrap(await svc.updateByParams({ ids: [mine.id], name: "mine-renamed" }));
        const ordered = unwrap(await svc.queryByParams({})).map((r) => r.id);
        unwrap(await svc.reorderByIds([mine.id, ...ordered.filter((id) => id !== mine.id)]));

        await unwrap(svc.resetDefaults());

        const rules = unwrap(await svc.queryByParams({}));
        assert.deepEqual(rules.map((r) => r.id), BUILTIN_IDS, "只剩出厂 7 条（用户规则已清）");
        assert.equal(
            rules.find((r) => r.id === 5)!.enabled,
            true,
            "重种后内置恢复默认启用（禁用态随清表复位）"
        );
        assert.ok(sortOrdersAreConsecutiveFromOne(rules), "重种后出厂顺序号连续 1..7");
    });

    it("seed 幂等不覆盖存量行（禁用内置后重跑 seed 保持禁用，D3）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        unwrap(await svc.setEnabledByParams({ ids: [6], enabled: false }));
        await BuiltinSmartSortRules.seed(ctx.conn);
        const rules = unwrap(await svc.queryByParams({}));
        assert.equal(rules.find((r) => r.id === 6)!.enabled, false, "INSERT OR IGNORE 不覆盖存量禁用态");
        assert.equal(rules.find((r) => r.id === 5)!.enabled, true);
    });
});

// T-SR3（export→import round-trip / v1 兼容 / 拒绝重复与非法规则）三条用例
// 随 YAML bundle 通道整体移除退役：manager/service 的 exportRules/importRules
// 已删（commit 7bcf7c3b4，与 SmartSortRuleIo 同批），无替代入口。

describe("T-SR4: 非法正则/零捕获组/非法 flags 被拒", () => {
    it("insert 拒绝不可编译 pattern（INVALID_PATTERN）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        await rejectsErr(
            () => svc.insert({ name: "bad", pattern: "第([0-9]+章" }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_PATTERN")
        );
    });

    it("insert 拒绝零捕获组 pattern（INVALID_ARGUMENT）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        await rejectsErr(
            () => svc.insert({ name: "bad", pattern: "第[0-9]+章" }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_ARGUMENT")
        );
    });

    it("D13：fixed 档不强制捕获组；切回 smart 时零捕获组才被拒", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        // fixed 档 + 无捕获组：合法（命中即哨兵，捕获组被忽略）。
        const fixed = unwrap(await svc.insert({
            name: "序章类",
            pattern: "^序章",
            captureKind: "fixed_min",
        }));
        assert.equal(fixed.captureKind, "fixed_min");
        // fixed 档 + 捕获组共存：同样合法（固定元组优先）。
        unwrap(await svc.insert({
            name: "终章类",
            pattern: "^(终章|尾声)([0-9]*)",
            captureKind: "fixed_max",
        }));
        // 切回 smart：零捕获组开始被拒（按合并后档位校验；内容修改须给全字段）。
        await rejectsErr(
            () => svc.updateByParams({
                ids: [fixed.id],
                name: "序章类",
                pattern: "^序章",
                flags: "",
                captureKind: "smart",
            }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_ARGUMENT")
        );
    });

    it("insert/updateByParams 拒绝非法 flags（非 gimsuy 字符 / 重复）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("smartSortRuleService");
        await rejectsErr(
            () => svc.insert({ name: "bad", pattern: "(\\d+)", flags: "gx" }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_ARGUMENT")
        );
        await rejectsErr(
            () => svc.insert({ name: "bad", pattern: "(\\d+)", flags: "gg" }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_ARGUMENT")
        );
        const ok = unwrap(await svc.insert({
            name: "ok",
            pattern: "(\\d+)",
            flags: "i",
        }));
        await rejectsErr(
            () => svc.updateByParams({
                ids: [ok.id],
                name: "ok",
                pattern: "(\\d+)",
                flags: "x",
                captureKind: "smart",
            }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_ARGUMENT")
        );
        unwrap(await svc.updateByParams({
            ids: [ok.id],
            name: "ok",
            pattern: "(\\d+)",
            flags: "gi",
            captureKind: "smart",
        }));
        const stillOk = unwrap(await svc.queryByParams({ id: ok.id }));
        assert.equal(stillOk[0]!.flags, "gi");
    });
});