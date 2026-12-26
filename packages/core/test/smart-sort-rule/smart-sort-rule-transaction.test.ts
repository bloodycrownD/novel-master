/**
 * C1-6 / C1-7：smart-sort 多语句写入口的事务化 + `renumber` 批量下沉。
 *
 * 新 API 重写说明（Params 化 CRUD 之后）：多语句事务写入口只剩
 * `resetDefaults`（deleteAll + insertBatch 包一个事务）；insert /
 * updateByParams / setEnabledByParams / deleteByParams / reorderByIds /
 * queryByParams 全是单语句入口（零事务），原子性由 SQL 单语句语义保证。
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
 * - `updateByParams` / `updateSortOrders` 的计数打在 **repository prototype** 上，不在 service 上。
 *
 * 随旧 API 退役的用例（依据见各条）：
 * - 旧 T-SRTX1/2/4（importRules 中途失败回滚 / 恰好一次事务 / 校验段事务外）：
 *   importRules/exportRules 已随 YAML bundle 通道整体移除
 *   （commit 7bcf7c3b4，与 SmartSortRuleIo 同批），无替代入口；
 *   「校验失败零事务零写入」的意图改由 insert 校验失败承载（新 T-SRTX4）。
 * - 旧 T-SRTX6（deleteBatch / setEnabledBatch 中途失败零半删）：多语句批量写入口
 *   已不存在——deleteByParams 是一条 DELETE、setEnabledByParams 是一条 UPDATE，
 *   「中途失败」不再有可注入面，原子性是单语句语义的结构性保证。
 * - 旧 T-SRTX9（reorderRules 校验失败零事务）：reorderByIds 不再做覆盖校验
 *   （见 smart-sort-rule.service.test.ts 头部说明）；空列表 no-op 的零事务性质
 *   由新 T-SRTX9 承载。
 */
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  beforeEach, describe, it  } from "node:test";
import {  AppErrorOps  } from "@/api/common/errors/app-error.js";
import {  SmartSortRuleRepository  } from "@/internal/domain/repository/smart-sort-rule/impl/smart-sort-rule.repository.js";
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

/**
 * 语句分类：整表 insert / delete / 整行 update 记账；reorderByIds 的批量
 * sort_order CASE UPDATE 不算逐条写（旧纪律不变）。
 */
function writeOpOf(sql: string): WriteOp | null {
    if (/^\s*INSERT\s+INTO\s+smart_sort_rule\b/.test(sql)) {
        return "insert";
    }
    if (/^\s*DELETE\s+FROM\s+smart_sort_rule\b/.test(sql)) {
        return "delete";
    }
    if (/^\s*UPDATE\s+smart_sort_rule\b/.test(sql) && !sql.includes("sort_order = CASE")) {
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

/** 恢复出厂（清全表 + 重种内置）后装计数观测面。 */
async function resetToClean(): Promise<Harness> {
    unwrap(await createRawManager().resetDefaults());
    return makeHarness();
}

function createRawManager(): SmartSortRuleManager {
    // 原始管理器（无计数连接）：直接用夹具当代条目里的 conn 行。
    freshCore(getNovelMasterTestContext().conn);
    return getInternalRow("smartSortRuleManager");
}

describe("smart-sort 多语句写入口的事务化（C1-6 / C1-7）", () => {
    let h: Harness;
    beforeEach(async () => {
        h = await resetToClean();
    });

    it("T-SRTX3 单语句入口零事务", async () => {
        const before = h.txCalls();
        const created = unwrap(await h.service.insert({
            name: "单条",
            pattern: "第([0-9]+)话",
        }));
        await h.service.queryByParams({});
        unwrap(await h.service.updateByParams({ ids: [created.id], description: "改" }));
        unwrap(await h.service.setEnabledByParams({ ids: [created.id], enabled: false }));
        unwrap(await h.service.reorderByIds([1, 2]));
        unwrap(await h.service.deleteByParams({ ids: [created.id] }));
        assert.equal(h.txCalls() - before, 0, "单语句入口不得开事务");
    });

    it("T-SRTX4 校验失败零事务、零写入", async () => {
        const before = h.txCalls();
        const hitsBefore = h.writeHits().length;
        await rejectsErr(
            () => h.service.insert({ name: "bad", pattern: "第([0-9]+章" }),
            (e: unknown) => AppErrorOps.is(e, "SMART_SORT_RULE_INVALID_PATTERN"),
        );
        assert.equal(h.txCalls() - before, 0, "校验失败不得开事务");
        assert.equal(h.writeHits().length, hitsBefore, "校验失败不得产生写语句");
    });

    it("T-SRTX5 resetDefaults 中途失败 → 全表不变", async () => {
        unwrap(await h.service.insert({
            name: "用户规则",
            pattern: "第([0-9]+)话",
        }));
        const beforeReset = unwrap(await h.service.queryByParams({}));
        // seed 现在是**一条** multi-values INSERT（insertBatch）：failOn("insert", 1)
        // 炸的就是它。deleteAll 已先跑（delete 口），失败后必须整体回滚。
        h.failOn("insert", 1);
        await rejectsErr(() => h.service.resetDefaults());
        assert.deepEqual(
            unwrap(await h.service.queryByParams({})),
            beforeReset,
            "resetDefaults 两段必须同生共死",
        );
    });

    it("T-SRTX7 resetDefaults 的写全部落在事务句柄上（连接身份断言）", async () => {
        const txBefore = h.txCalls();
        const hitsBefore = h.writeHits().length;
        unwrap(await h.service.resetDefaults());
        assert.equal(h.txCalls() - txBefore, 1, "resetDefaults 必须恰好一次事务");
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
        assert.ok(newHits.length >= 2, "deleteAll + insertBatch 两条写语句都应记账");
    });

    it("T-SRTX8 reorderByIds 下沉后零次逐条 update、一次批量", async () => {
        for (let i = 0; i < 20; i++) {
            unwrap(await h.service.insert({
                name: `R${i}`,
                pattern: `第([0-9]+)话${i}`,
            }));
        }
        const all = unwrap(await h.service.queryByParams({}));
        const reversed = [...all].reverse().map((r) => r.id);
        assert.equal(reversed.length, 27, "7 内置 + 20 用户");

        // 血缘：h.service 的行经 CoreServices（包出口 → dist 产物）构造，其仓储实例的原型是
        // dist 血缘的类原型；直接取 src 导入的 SmartSortRuleRepository.prototype 打补丁不会命中
        // （batchCalls 恒 0）。改从真实行实例取原型；src 导入仅留作类型标注。
        const proto = Object.getPrototypeOf(getInternalRow("smartSortRuleRepository")) as typeof SmartSortRuleRepository.prototype;
        const origUpdate = proto.updateByParams;
        const origBatch = proto.updateSortOrders;
        let updateCalls = 0;
        let batchCalls = 0;
        let pairsLen = 0;
        proto.updateByParams = function patched(this: SmartSortRuleRepository, ...args: never[]) {
            updateCalls += 1;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (origUpdate as any).apply(this, args);
        } as typeof origUpdate;
        proto.updateSortOrders = function patched(
            this: SmartSortRuleRepository,
            ...args: never[]
        ) {
            batchCalls += 1;
            const pairs = (args[0] ?? []) as readonly unknown[];
            pairsLen = pairs.length;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (origBatch as any).apply(this, args);
        } as typeof origBatch;
        try {
            unwrap(await h.service.reorderByIds(reversed));
        } finally {
            proto.updateByParams = origUpdate;
            proto.updateSortOrders = origBatch;
        }

        assert.equal(updateCalls, 0, "逐条 update 必须归零");
        assert.equal(batchCalls, 1, "renumber 必须一次批量（27 对 < 200 分片上限）");
        assert.equal(pairsLen, 27);
        const after = unwrap(await h.service.queryByParams({}));
        assert.deepEqual(
            after.map((r) => r.id),
            reversed,
        );
        assert.deepEqual(
            after.map((r) => r.sortOrder),
            after.map((_, i) => i + 1),
            "批量重排后 sort_order 连续 1..N",
        );
    });

    it("T-SRTX9 reorderByIds 空列表 no-op：零事务、零写入", async () => {
        const before = h.txCalls();
        const hitsBefore = h.writeHits().length;
        unwrap(await h.service.reorderByIds([]));
        assert.equal(h.txCalls() - before, 0, "空列表不得开事务");
        assert.equal(h.writeHits().length, hitsBefore, "空列表不得产生写语句");
    });

    it("T-SRTX10 600 条分片重排不触发 too many SQL variables", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = createRawManager();
        unwrap(await svc.resetDefaults());
        // 造 600 条用户规则（id 自增发号、builtin 缺省 0；sort_order 从 8 起避开内置 1..7）。
        const now = Date.now();
        for (let i = 0; i < 600; i++) {
            await ctx.conn.execute(
                `INSERT INTO smart_sort_rule (name, pattern, flags, capture_kind, description, enabled, sort_order,
    created_at_ms, updated_at_ms)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
                [`n${i}`, `第([0-9]+)话${i}`, "", "smart", null, i + 8, now, now],
            );
        }
        const all = unwrap(await svc.queryByParams({}));
        assert.equal(all.length, 607);
        const reversed = [...all].reverse().map((r) => r.id);
        // 607 对 > 200 分片上限：仓储必须分片下发，单条语句不得撞 SQL 变量上限。
        unwrap(await svc.reorderByIds(reversed));
        const after = unwrap(await svc.queryByParams({}));
        assert.deepEqual(
            after.map((r) => r.id),
            reversed,
        );
        assert.deepEqual(
            after.map((r) => r.sortOrder),
            after.map((_, i) => i + 1),
        );
    });
});