/**
 * C1-6 / C1-7：smart-sort 多语句写入口的事务化 + `renumber` 批量下沉。
 *
 * 观测面（事务写法定稿后的形状）：管理器零参、事务一律经 `BaseManager.transactional`
 * 开，仓储由事务范围容器按事务连接现造——测试没有可替换的仓储取件口了，所以故障
 * 注入与连接身份都落在**连接**这一层：计数连接装进 conn 条目，事务回调收到的句柄
 * 再包一层；每条 `smart_sort_rule` 写语句（insert / delete / 整行 update）在这里记下
 * 「跑在哪条连接上」，并可按调用序号抛错。
 *
 * ⚠️ 观测面纪律：
 * - 原子性断言用「调用前后全表逐条 deepEqual」——**不得**用「deleteAll 被调用过」
 *   当断言（那对回滚无牙齿）；
 * - 连接身份断言来自写语句实际跑过的连接（事务内必须是 `transaction` 回调收到的句柄）；
 * - `update` / `updateSortOrders` 的计数打在 **repository prototype** 上，不在 service 上。
 */
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  beforeEach, describe, it  } from "node:test";
import {  SmartSortRule  } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import {  SqliteSmartSortRuleRepository  } from "@/internal/domain/repository/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import type { SmartSortRuleManager } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { CoreServices } from "@novel-master/core/registry";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";

novelMasterTestFixture();

type WriteOp = "insert" | "delete" | "update";

interface Harness {
    readonly service: SmartSortRuleManager;
    readonly txCalls: () => number;
    /** 开测以来每条 smart_sort_rule 写语句跑在哪条连接上。 */
    readonly writeHits: () => readonly { readonly op: WriteOp; readonly conn: unknown }[];
    /**
     * 最近一次 `transaction` 回调收到的 tx 句柄（I4 连接身份断言的真源）。
     *
     * ⚠ 不能拿根连接当比较对象：事务外的写语句记到的是根连接 ctx.conn，
     * 拿它当基准的「事务内不等于根连接」断言对「事务外写」这一回归没有牙齿。
     */
    readonly seenTx: () => TdbcConnection | null;
    /** 下一个 insert/delete/update 的第几次调用抛错（0 = 不抛）。 */
    failOn: (op: WriteOp, nth: number) => void;
}

/** 语句分类：整行 insert / delete / 整行 update 记账；renumber 的批量 sort_order UPDATE 不算逐条写。 */
function writeOpOf(sql: string): WriteOp | null {
    if (/^\s*INSERT\s+INTO\s+smart_sort_rule\b/.test(sql)) {
        return "insert";
    }
    if (/^\s*DELETE\s+FROM\s+smart_sort_rule\b/.test(sql)) {
        return "delete";
    }
    if (/^\s*UPDATE\s+smart_sort_rule\s+SET\s+name\b/.test(sql)) {
        return "update";
    }
    return null;
}

function makeHarness(): Harness {
    const ctx = getNovelMasterTestContext();
    const writeHits: { op: WriteOp; conn: unknown }[] = [];
    const failAt = new Map<WriteOp, number>();
    const counters = new Map<WriteOp, number>();
    let txCalls = 0;
    let lastTx: TdbcConnection | null = null;

    const observe = (owner: unknown, sql: string): void => {
        const op = writeOpOf(sql);
        if (op == null) {
            return;
        }
        writeHits.push({ op, conn: owner });
        const n = (counters.get(op) ?? 0) + 1;
        counters.set(op, n);
        if (failAt.get(op) === n) {
            throw new Error(`injected ${op} failure #${n}`);
        }
    };

    const origTx = ctx.conn.transaction.bind(ctx.conn);
    const countingConn: TdbcConnection = {
        execute: (sql, p) => {
            observe(countingConn, sql);
            return ctx.conn.execute(sql, p);
        },
        query: (sql, p) => ctx.conn.query(sql, p),
        batch: (sql, pl) => ctx.conn.batch(sql, pl),
        transaction: (fn) => {
            txCalls += 1;
            // 包一层：记下回调收到的句柄，并让事务内的写语句把「跑在这条句柄上」记下来。
            return origTx((tx) => {
                lastTx = tx;
                return fn({
                    execute: (sql, p) => {
                        observe(tx, sql);
                        return tx.execute(sql, p);
                    },
                    query: (sql, p) => tx.query(sql, p),
                    batch: (sql, pl) => tx.batch(sql, pl),
                    transaction: (nested) => tx.transaction(nested),
                    close: () => tx.close(),
                });
            });
        },
        close: () => ctx.conn.close(),
    };

    freshCore(countingConn);
    CoreServices.register("conn", countingConn);

    return {
        service: getInternalRow("smartSortRuleManager"),
        txCalls: () => txCalls,
        writeHits: () => writeHits,
        seenTx: () => lastTx,
        failOn: (op, nth) => {
            counters.delete(op);
            failAt.set(op, nth);
        },
    };
}

async function resetToClean(): Promise<Harness> {
    const svc = createRawService();
    for (const rule of unwrap(await svc.listRules())) {
        if (!SmartSortRule.isBuiltinId(rule.ruleId)) {
            unwrap(await svc.deleteRule(rule.ruleId));
        }
    }
    unwrap(await svc.resetDefaults());
    return makeHarness();
}

function createRawService(): SmartSortRuleManager {
    // 原始服务（无计数连接）：直接用夹具当代条目里的 conn 行。
    freshCore(getNovelMasterTestContext().conn);
    return getInternalRow("smartSortRuleManager");
}
describe("smart-sort 多语句写入口的事务化（C1-6 / C1-7）", () => {
    let h: Harness;
    beforeEach(async () => {
        h = await resetToClean();
    });

    it("T-SRTX1 importRules 中途失败 → 全表逐条不变（deleteAll 被回滚）", async () => {
        const before = unwrap(await h.service.listRules());
        // 造一个 3 条规则的 bundle，让第 2 条 insert 抛错。
        const doc = {
            schemaVersion: 1 as const,
            rules: [1, 2, 3].map((i) => ({
                ruleId: `rule-imp-${i}`,
                name: `导入${i}`,
                pattern: `第([0-9]+)话${i}`,
                flags: "",
                enabled: true,
                sortOrder: i,
            })),
        };
        h.failOn("insert", 2);
        // 事务写法定稿：importRules 的失败走 Result.err（不再 throw），断言拿 Err 分支。
        await rejectsErr(() => h.service.importRules(doc));
        assert.deepEqual(unwrap(await h.service.listRules()), before, "deleteAll 必须被回滚");
    });

    it("T-SRTX2 importRules 恰好一次事务，返回值即事务内读", async () => {
        h = await resetToClean();
        const before = h.txCalls();
        const doc = {
            schemaVersion: 1 as const,
            rules: [
                {
                    ruleId: "rule-imp-a",
                    name: "A",
                    pattern: "第([0-9]+)话",
                    flags: "",
                    enabled: true,
                    sortOrder: 1,
                },
            ],
        };
        const out = unwrap(await h.service.importRules(doc));
        assert.equal(h.txCalls() - before, 1, "importRules 必须恰好一次事务");
        assert.deepEqual(
            out.map((r) => r.ruleId),
            ["rule-imp-a"],
        );
    });

    it("T-SRTX3 单语句入口零事务", async () => {
        h = await resetToClean();
        const before = h.txCalls();
        const created = unwrap(await h.service.createRule({
            name: "单条",
            pattern: "第([0-9]+)话",
            description: null,
        }));
        await h.service.listRules();
        unwrap(await h.service.updateRule(created.ruleId, { description: "改" }));
        unwrap(await h.service.setEnabled(created.ruleId, false));
        unwrap(await h.service.deleteRule(created.ruleId));
        assert.equal(h.txCalls() - before, 0, "单语句入口不得开事务");
    });

    it("T-SRTX4 校验失败零事务、零写入", async () => {
        h = await resetToClean();
        const before = h.txCalls();
        const rules = unwrap(await h.service.listRules());
        const doc = {
            schemaVersion: 1 as const,
            rules: [
                { ...toWire(rules[0]!) },
                { ...toWire(rules[0]!) },
            ],
        };
        await rejectsErr(() => h.service.importRules(doc));
        assert.equal(h.txCalls() - before, 0, "校验段必须在事务外");
    });

    it("T-SRTX5 resetDefaults 中途失败 → 全表不变", async () => {
        unwrap(await h.service.createRule({
            name: "用户规则",
            pattern: "第([0-9]+)话",
            description: null,
        }));
        const beforeReset = unwrap(await h.service.listRules());
        // `failOn` 计的是**全局**第 N 次 insert：上面 createRule 已经吃掉 1 次，
        // 所以这里 failOn("insert", 3) 炸的是 resetDefaults 里 seed 的**第 2** 条
        // （seed 共 7 条，够用，不影响结果）。别把它读成「seed 的第 3 条」。
        h.failOn("insert", 3);
        await rejectsErr(() => h.service.resetDefaults());
        assert.deepEqual(
            unwrap(await h.service.listRules()),
            beforeReset,
            "resetDefaults 三段必须同生共死",
        );
    });

    it("T-SRTX6 deleteBatch / setEnabledBatch 中途失败 → 零半删", async () => {
        const a = unwrap(await h.service.createRule({
            name: "A",
            pattern: "第([0-9]+)话",
            description: null,
        }));
        const b = unwrap(await h.service.createRule({
            name: "B",
            pattern: "第([0-9]+)章",
            description: null,
        }));
        const c = unwrap(await h.service.createRule({
            name: "C",
            pattern: "第([0-9]+)篇",
            description: null,
        }));
        const beforeIds = unwrap(await h.service.listRules()).map((r) => r.ruleId);

        h.failOn("delete", 2);
        // 事务写法定稿：deleteBatch 的失败走 Result.err（不再 throw），断言拿 Err 分支。
        await rejectsErr(() => h.service.deleteBatch([a.ruleId, b.ruleId, c.ruleId]));
        assert.deepEqual(
            unwrap(await h.service.listRules()).map((r) => r.ruleId),
            beforeIds,
            "deleteBatch 不得半删",
        );

        h = await resetToClean();
        const before = unwrap(await h.service.listRules());
        h.failOn("update", 2);
        await rejectsErr(() =>
            h.service.setEnabledBatch(
                [before[0]!.ruleId, before[1]!.ruleId, before[2]!.ruleId],
                false,
            ),
        );
        assert.deepEqual(
            unwrap(await h.service.listRules()).map((r) => r.enabled),
            before.map((r) => r.enabled),
            "setEnabledBatch 不得半改",
        );
    });

    it("T-SRTX7 setEnabledBatch 的写全部落在事务内（连接身份断言）", async () => {
        h = await resetToClean();
        const rules = unwrap(await h.service.listRules());
        const hitsBefore = h.writeHits().length;
        await h.service.setEnabledBatch(
            [rules[0]!.ruleId, rules[1]!.ruleId],
            false,
        );
        const newHits = h.writeHits().slice(hitsBefore);
        // 事务内建的仓储拿的必须是 `transaction` 回调收到的那个 tx 句柄。
        //
        // ⚠ 旧断言比的是 `!== ctx.conn`，而 service 的**根连接是 countingConn**
        // （一个包装对象），不是 `ctx.conn` ⇒ 「事务内经根连接造仓储」这一回归
        // 记录到的也是 countingConn，`countingConn !== ctx.conn` 照样成立 ⇒ 恒真。
        // cr1-c1 P2-4：改成与回调传入句柄的**对象同一性**（spec C1-7 I4 原文口径）。
        const seenTx = h.seenTx();
        assert.ok(seenTx != null, "本轮必须真的开过一次事务");
        for (const { conn: c } of newHits) {
            assert.equal(
                c,
                seenTx,
                "事务内不得经根连接造仓储（AsyncMutex 不可重入）",
            );
        }
        assert.ok(newHits.length >= 1);
    });

    it("T-SRTX8 renumber 下沉后零次逐条 update、一次批量", async () => {
        h = await resetToClean();
        const created: string[] = [];
        for (let i = 0; i < 20; i++) {
            const r = unwrap(await h.service.createRule({
                name: `R${i}`,
                pattern: `第([0-9]+)话${i}`,
                description: null,
            }));
            created.push(r.ruleId);
        }
        const all = unwrap(await h.service.listRules());
        const reversed = [...all].reverse().map((r) => r.ruleId);

        const proto = SqliteSmartSortRuleRepository.prototype;
        const origUpdate = proto.update;
        const origBatch = proto.updateSortOrders;
        let updateCalls = 0;
        let batchCalls = 0;
        let pairsLen = 0;
        proto.update = function patched(this: SqliteSmartSortRuleRepository, ...args: never[]) {
            updateCalls += 1;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (origUpdate as any).apply(this, args);
        } as typeof origUpdate;
        proto.updateSortOrders = function patched(
            this: SqliteSmartSortRuleRepository,
            ...args: never[]
        ) {
            batchCalls += 1;
            const pairs = (args[0] ?? []) as readonly unknown[];
            pairsLen = pairs.length;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (origBatch as any).apply(this, args);
        } as typeof origBatch;
        try {
            unwrap(await h.service.reorderRules(reversed));
        } finally {
            proto.update = origUpdate;
            proto.updateSortOrders = origBatch;
        }

        assert.equal(updateCalls, 0, "逐条 update 必须归零");
        assert.equal(batchCalls, 1, "renumber 必须一次批量");
        assert.ok(pairsLen > 0 && pairsLen <= reversed.length);
        const after = unwrap(await h.service.listRules());
        assert.deepEqual(
            after.map((r) => r.ruleId),
            reversed,
        );
        assert.deepEqual(
            after.map((r) => r.sortOrder),
            after.map((_, i) => i + 1),
            "批量重排后 sort_order 连续 1..N",
        );
        assert.ok(created.length === 20);
    });

    it("T-SRTX9 reorderRules 校验失败零事务", async () => {
        h = await resetToClean();
        const before = h.txCalls();
        const rules = unwrap(await h.service.listRules());
        await rejectsErr(() => h.service.reorderRules([rules[0]!.ruleId]));
        assert.equal(h.txCalls() - before, 0, "校验必须留在事务外");
    });

    it("T-SRTX10 600 对分片重排不触发 too many SQL variables", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = createRawService();
        for (const r of unwrap(await svc.listRules())) {
            if (!SmartSortRule.isBuiltinId(r.ruleId)) {
                unwrap(await svc.deleteRule(r.ruleId));
            }
        }
        await svc.resetDefaults();
        // 造 600 条规则（bulk insert 走 conn.batch，避免 600 次往返）。
        const ids: string[] = [];
        const now = Date.now();
        for (let i = 0; i < 600; i++) {
            const id = `bulk-${i}`;
            ids.push(id);
            await ctx.conn.execute(
                `INSERT INTO smart_sort_rule (rule_id, name, pattern, flags, capture_kind, description, enabled, sort_order,
    created_at_ms, updated_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
                [id, `n${i}`, `第([0-9]+)话${i}`, "", "smart", null, i + 1, now, now],
            );
        }
        const all = unwrap(await svc.listRules());
        const reversed = [...all].reverse().map((r) => r.ruleId);
        assert.equal(reversed.length, 607);
        const out = unwrap(await svc.reorderRules(reversed));
        assert.equal(out.length, 607);
        assert.equal(ids.length, 600);
    });
});

function toWire(rule: {
    ruleId: string;
    name: string;
    pattern: string;
    flags: string;
    enabled: boolean;
    sortOrder: number;
    description: string | null;
}): {
    ruleId: string;
    name: string;
    pattern: string;
    flags: string;
    enabled: boolean;
    sortOrder: number;
    description: string | null;
} {
    return {
        ruleId: rule.ruleId,
        name: rule.name,
        pattern: rule.pattern,
        flags: rule.flags,
        enabled: rule.enabled,
        sortOrder: rule.sortOrder,
        description: rule.description,
    };
}