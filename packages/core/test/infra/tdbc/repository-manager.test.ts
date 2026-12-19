/**
 * 事务入口 RepositoryManager 逻辑测试（对象装配方案红线「管理器不碰连接」，事务入口
 * 迁移六片，按负责人定稿的单一入口 execute / Outcome 形态）：同一事务里两次 get 同类
 * 同实例、回调返回 completed 提交后外面读得到、回调返回 failed / cancelled 整体回滚
 * 且分支原样交还、回调里冒出的异常由入口收成 failed、回调里再写 execute 在类型上写
 * 不出来（@ts-expect-error 证明）、带其余构造参数的 get 照旧可用、换代后事务外 get
 * 拿到新连接上的仓储。真实 better-sqlite3 内存库 + bootstrap 建表，走 freshCore 装代、
 * getInternalRow 取内部行（与生产装配同构）。
 *
 * @module test/infra/tdbc/repository-manager
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap } from "../../../src/internal/bootstrap/novel-master-bootstrap.js";
import { AppError } from "../../../src/api/common/errors/app-error.js";
import { SqliteProjectRepository } from "../../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import { SqliteMessageRepository } from "../../../src/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { RepositoryManager } from "../../../src/internal/infra/tdbc/logic/repository-manager.js";
import type { TxRepositories } from "../../../src/internal/infra/tdbc/ports/repository-manager.port.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { freshCore, getInternalRow } from "../../helpers/fresh-core.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import { CoreContainer } from "../../../src/api/registry/core-container.js";
import { Transactional } from "../../../src/internal/infra/tdbc/transactional.js";

/** 独立内存库（每次 open 一个新库）+ bootstrap 建全表。 */
const openMemoryDb = async (): Promise<TdbcConnection> => {
    const opened = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(opened);
    return opened;
};

let conn: TdbcConnection;
/** 换代用例的两个库：gen-a 落 A 库、gen-b 落 B 库，库间互不可见。 */
let connA: TdbcConnection;
let connB: TdbcConnection;

before(async () => {
    BetterSqlite3Register.register();
    conn = await openMemoryDb();
    connA = await openMemoryDb();
    connB = await openMemoryDb();
    // 主代：下面除换代用例外都经内部行 repos 用这一代。
    freshCore(conn);
});

after(async () => {
    await conn.close();
    await connA.close();
    await connB.close();
});

describe("RepositoryManager", () => {
    it("同一事务里两次 get 同一个仓储类拿到同一个实例", async () => {
        await Transactional.execute(async tx => {
            assert.strictEqual(tx.get(SqliteProjectRepository), tx.get(SqliteProjectRepository));
            return { kind: "completed", value: undefined };
        });
    });

    it("事务外两次 get 同一个仓储类拿到同一个实例（懒造并缓存）", () => {
        const repos = getInternalRow("repositoryManager");
        assert.strictEqual(repos.get(SqliteProjectRepository), repos.get(SqliteProjectRepository));
    });

    it("回调返回 completed：提交后外面读得到完整数据", async () => {
        const repos = getInternalRow("repositoryManager");
        const now = Date.now();
        const result = await Transactional.execute(async tx => {
            const projects = tx.get(SqliteProjectRepository);
            await projects.insert({ id: "commit-p1", name: "一", createdAtMs: now, updatedAtMs: now });
            await projects.insert({ id: "commit-p2", name: "二", createdAtMs: now, updatedAtMs: now });
            return { kind: "completed", value: "ok" };
        });
        assert.ok(result.kind === "completed" && result.value === "ok");
        // 提交后外面读：两条完整入库，不存在只落了第一条的半截状态。
        const ids = unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).map(p => p.id);
        assert.ok(ids.includes("commit-p1"));
        assert.ok(ids.includes("commit-p2"));
    });

    it("回调返回 failed：整体回滚且分支原样交还", async () => {
        const repos = getInternalRow("repositoryManager");
        const now = Date.now();
        // 回调里不许 throw：失败写成返回 failed，入口整体回滚并把分支原样交还。
        const error = new AppError("CHAT_NOT_FOUND", { kind: "project", id: "failed-p" });
        const result = await Transactional.execute(async tx => {
            await tx.get(SqliteProjectRepository).insert({ id: "failed-p", name: "半截", createdAtMs: now, updatedAtMs: now });
            return { kind: "failed", error };
        });
        assert.strictEqual(result.kind, "failed");
        assert.ok(result.kind === "failed" && result.error === error);
        assert.ok(!unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).some(p => p.id === "failed-p"));
    });

    it("回调返回 cancelled：整体回滚且分支原样交还", async () => {
        const repos = getInternalRow("repositoryManager");
        const now = Date.now();
        // 取消不是错误：中断写成返回 cancelled，不许塞进 failed。
        const result = await Transactional.execute(async tx => {
            await tx.get(SqliteProjectRepository).insert({ id: "cancelled-p", name: "半截", createdAtMs: now, updatedAtMs: now });
            return { kind: "cancelled", reason: "user-stop" };
        });
        assert.deepStrictEqual(result, { kind: "cancelled", reason: "user-stop" });
        assert.ok(!unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).some(p => p.id === "cancelled-p"));
    });

    it("回调里冒出异常：由入口收成 failed（域错误沿 cause 链解包），数据回滚", async () => {
        const repos = getInternalRow("repositoryManager");
        const now = Date.now();
        // 仓储方法内部抛出的域错误过驱动事务边界被包成 TdbcError，入口沿 cause 链解包收进 failed。
        const result = await Transactional.execute(async tx => {
            await tx.get(SqliteProjectRepository).insert({ id: "rollback-p", name: "半截", createdAtMs: now, updatedAtMs: now });
            throw new AppError("CHAT_NOT_FOUND", { kind: "project", id: "rollback-p" });
        });
        assert.ok(result.kind === "failed");
        if (result.kind === "failed") assert.strictEqual(result.error.key, "CHAT_NOT_FOUND");
        assert.ok(!unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).some(p => p.id === "rollback-p"));
    });

    it("回调里再写 execute 在类型上写不出来（@ts-expect-error 证明）", () => {
        assert.ok(typeof (async (_repos: TxRepositories) => {
            // @ts-expect-error — TxRepositories 只有 get：回调里想再开一层事务在类型上写不出来
            await Transactional.execute(async () => undefined);
        }) === "function");
    });

    it("带其余构造参数的 get：参数原样传给仓储，每次现造不缓存", async () => {
        const repos = getInternalRow("repositoryManager");
        const yieldFn = async () => undefined;
        const withYield = repos.get(SqliteMessageRepository, yieldFn);
        const again = repos.get(SqliteMessageRepository, yieldFn);
        assert.notStrictEqual(again, withYield);
        assert.strictEqual(repos.get(SqliteMessageRepository), repos.get(SqliteMessageRepository));
        assert.strictEqual((withYield as unknown as { yieldFn?: unknown }).yieldFn, yieldFn);
        assert.strictEqual((again as unknown as { yieldFn?: unknown }).yieldFn, yieldFn);
        assert.strictEqual((repos.get(SqliteMessageRepository) as unknown as { yieldFn?: unknown }).yieldFn, undefined);
    });

    it("换代后事务外 get 拿到的是新连接上的仓储", async () => {
        const now = Date.now();
        freshCore(connA);
        // 直接 new（绕开行缓存），单独验类内的连接代际校验：换代不换实例时 get 也要重造。
        const manager = new RepositoryManager();
        const first = manager.get(SqliteProjectRepository);
        await first.insert({ id: "gen-a", name: "A代", createdAtMs: now, updatedAtMs: now });

        freshCore(connB);
        const second = manager.get(SqliteProjectRepository);
        assert.notStrictEqual(second, first);
        await second.insert({ id: "gen-b", name: "B代", createdAtMs: now, updatedAtMs: now });

        const listB = unwrap(await manager.get(SqliteProjectRepository).queryByParams({ deleted: false }));
        assert.ok(listB.some(p => p.id === "gen-b"));
        assert.ok(!listB.some(p => p.id === "gen-a"));
        const listA = unwrap(await first.queryByParams({ deleted: false }));
        assert.ok(listA.some(p => p.id === "gen-a"));
        assert.ok(!listA.some(p => p.id === "gen-b"));
    });

    it("scoped(连接)：仓储绑指定的连接写库，与当代条目连接互不串（当代 get/execute 照常）", async () => {
        const now = Date.now();
        freshCore(connA); // 重装一代：当代条目连接明确是 connA，行缓存清空
        const repos = getInternalRow("repositoryManager");
        const scopedB = Transactional.scoped(connB);
        await scopedB.get("projectRepository").insert({ id: "scoped-b", name: "B库", createdAtMs: now, updatedAtMs: now });
        // scoped(connB) 的仓储写进 B 库：当代条目连接（connA）读不到它，scoped(connB) 读得到
        assert.ok(!unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).some(p => p.id === "scoped-b"));
        assert.ok(unwrap(await scopedB.get("projectRepository").queryByParams({ deleted: false })).some(p => p.id === "scoped-b"));
        // 当代连接那套照常：get 懒造缓存、写入落 connA
        await repos.get(SqliteProjectRepository).insert({ id: "gen-a-scoped", name: "A库", createdAtMs: now, updatedAtMs: now });
        assert.strictEqual(repos.get(SqliteProjectRepository), repos.get(SqliteProjectRepository));
        assert.ok(unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).some(p => p.id === "gen-a-scoped"));
    });

    it("scoped(连接) + conn.transaction：回调里 tx 取的仓储绑在事务上，提交后外面读得到", async () => {
        const repos = getInternalRow("repositoryManager");
        const now = Date.now();
        const result = await connB.transaction(async tx => {
            const scope = Transactional.scoped(tx);
            assert.strictEqual(scope.get("projectRepository"), scope.get("projectRepository"));
            await scope.get("projectRepository").insert({ id: "scoped-tx", name: "事务", createdAtMs: now, updatedAtMs: now });
            return "done";
        });
        assert.strictEqual(result, "done");
        assert.ok(unwrap(await Transactional.scoped(connB).get("projectRepository").queryByParams({ deleted: false })).some(p => p.id === "scoped-tx"));
        assert.ok(!unwrap(await repos.get(SqliteProjectRepository).queryByParams({ deleted: false })).some(p => p.id === "scoped-tx"));
    });

    it("scoped(连接) + conn.transaction：回调抛错整体回滚且错误沿 cause 链原样可达", async () => {
        const now = Date.now();
        const marker = new Error("boom");
        await assert.rejects(
            connB.transaction(async tx => {
                const scope = Transactional.scoped(tx);
                await scope.get("projectRepository").insert({ id: "scoped-rollback", name: "半截", createdAtMs: now, updatedAtMs: now });
                throw marker;
            }),
            (err: unknown) => {
                let cur: unknown = err;
                while (typeof cur === "object" && cur !== null) {
                    if (cur === marker) return true;
                    cur = (cur as { cause?: unknown }).cause;
                }
                return false;
            },
        );
        assert.ok(!unwrap(await Transactional.scoped(connB).get("projectRepository").queryByParams({ deleted: false })).some(p => p.id === "scoped-rollback"));
    });
});

describe("事务范围容器（execute 回调收到的 TxScope）", () => {
    const now = 1700000000000;
    const nameOf = async (id: string) => unwrap(await getInternalRow("repositoryManager").get(SqliteProjectRepository).queryById(id))?.name;

    it("按行名取范围行：给的是事务内实例，不是事务外那个；同一事务里两次取同一个", async () => {
        const outside = CoreContainer.get("projectManager");
        await Transactional.execute(async (scope) => {
            const inside = scope.get("projectManager");
            assert.notStrictEqual(inside, outside);
            assert.strictEqual(scope.get("projectManager"), inside);
            return { kind: "completed", value: undefined };
        });
    });

    it("事务内实例的方法落在事务连接上：事务里读得到、回调返回 failed 后外面看不到", async () => {
        await getInternalRow("repositoryManager").get(SqliteProjectRepository).insert({ id: "scope-p1", name: "原名", createdAtMs: now, updatedAtMs: now });
        const outcome = await Transactional.execute(async (scope) => {
            const renamed = await scope.get("projectManager").rename("scope-p1", "事务内改名");
            assert.ok(renamed.ok);
            // 事务里只能经事务范围容器读（事务外取件口要等事务放锁，这里用了就是死锁）。
            assert.equal(unwrap(await scope.get(SqliteProjectRepository).queryById("scope-p1"))?.name, "事务内改名");
            return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { kind: "project", id: "scope-p1" }) };
        });
        assert.equal(outcome.kind, "failed");
        assert.equal(await nameOf("scope-p1"), "原名");
    });

    it("范围名单外的行给事务外实例；名单内的行给事务内实例", async () => {
        // 原用例钉的三个行（vfsTreeCopyManager / parentDirs / projectCopyGuard）已随文件树复制链删除；
        // 现在按 CORE_SCOPE_KEYS 选样：名单外的 kkvManager 两边同一个，名单内的 forkCopySeeder 事务里是另一个实例。
        const outsideKkv = CoreContainer.get("kkvManager");
        const outsideSeeder = CoreContainer.get("forkCopySeeder");
        await Transactional.execute(async (scope) => {
            assert.strictEqual(scope.get("kkvManager"), outsideKkv);
            assert.notStrictEqual(scope.get("forkCopySeeder"), outsideSeeder);
            assert.strictEqual(scope.get("forkCopySeeder"), scope.get("forkCopySeeder"));
            return { kind: "completed", value: undefined };
        });
    });

    it("事务里再经 repos 行开事务：收成 failed，不死锁", async () => {
        const outcome = await Transactional.execute(async (scope) => {
            const inTxRepos = scope.get("repositoryManager") as unknown as { execute(fn: () => Promise<{ kind: "completed"; value: number }>): Promise<{ kind: "failed"; error: { key: string } }> };
            const nested = await inTxRepos.execute(async () => ({ kind: "completed", value: 1 }));
            assert.equal(nested.kind, "failed");
            if (nested.kind === "failed") assert.equal(nested.error.key, "INFRA_UNEXPECTED_ERROR");
            return { kind: "completed", value: undefined };
        });
        assert.equal(outcome.kind, "completed");
    });
});
