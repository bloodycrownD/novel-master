/**
 * 事务入口（不进容器托管）：全应用只有这一个对象，连接在用的时候才从 conn 行取——换代、
 * 重建之后下一次调用拿到的就是新连接，所以它自己不需要是一个行。开事务用 execute，绑定
 * 调用方给的连接按行名取件用 scoped。
 *
 * 事务回调收到事务范围容器（`TxScope`）——回调里只许用它取件：用外面的取件口会拿到绑外
 * 连接的仓储，而外连接的互斥锁正被本事务握着，那是死锁不是报错。范围容器按仓储类取给绑
 * 事务连接的仓储；按行名取，范围名单内的行给事务内实例（仓储行用事务连接 new，其余行
 * 把取件口换成本容器），方法签名里不带事务参数。`TxScope` 只有 get，回调里再写 execute
 * 在类型上写不出来。
 *
 * @module infra/tdbc/transactional
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Pickup } from "@/api/registry/core-container.js";
import type { RepositoryConstructor, TxRepositories, TxScope } from "./ports/repository-manager.port.js";
import { Repositories } from "./logic/repository-manager.js";
import { TdbcTemplate } from "./logic/tdbc-template.js";
import { Failed } from "@/api/common/errors/outcome.js";

/** 入口自用的回滚信号（不许漏到调用方）：驱动事务只认抛错回滚——事务回调的返回值会被事务包装层无视，非 completed 分支包在信号里抛出驱动 ROLLBACK；execute 的 catch 沿驱动包出来的 cause 链把信号解出，分支原样交还。 */
class TxRollbackSignal<T> extends Error {
    constructor(readonly outcome: Exclude<Outcome<T>, { readonly kind: "completed" }>) {
        super("tx-rollback");
    }
}

/** 取件容器的行名与行值（事务入口在 infra，不引装配集合类型，经 Pickup 的签名取）。 */
type RowName = Parameters<Pickup["get"]>[0];
type RowValue = ReturnType<Pickup["get"]>;

/** 事务里按行名取 repos 拿到的旧取件口：按类取仓储照常（绑事务连接）；再开事务直接收成 failed——事务里取件一律用回调给的范围容器。 */
interface InTxRepositories extends TxRepositories {
    execute(): Promise<{ kind: "failed"; error: AppError }>;
    scoped(conn: TdbcConnection): Pickup;
}

/** 事务范围容器（execute 回调收到它）：按仓储类取走事务视图；按行名取，repos 给事务内取件口，范围名单内的行给事务内实例（按需现造、回调内缓存），其余行给事务外实例。 */
class TxScopeImpl {
    private readonly scopedRows = new Map<string, unknown>();
    private readonly container: Pickup;
    private readonly inTxRepos: InTxRepositories;
    private readonly repos: TxRepositories;

    /** txConn 是事务连接：仓储行的事务内实例用它 new。 */
    constructor(private readonly txConn: TdbcConnection) {
        this.repos = Repositories.on(new TdbcTemplate(txConn));
        // 编译期断言：byName 按行名给对应行值，泛型签名留在 Pickup["get"] 上。
        this.container = { get: ((name: RowName) => this.byName(name)) as Pickup["get"] };
        this.inTxRepos = {
            get: (ctor, ...rest) => this.repos.get(ctor, ...rest),
            execute: async () => (new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "事务内不能再开事务：事务里取件用回调给的事务范围容器" }))),
            scoped: conn => Transactional.scoped(conn),
        };
    }

    /** 两半的合流实现：字符串入参是行名，其余是仓储构造器；对外的两套重载声明在 TxScope 上。 */
    get(target: string | RepositoryConstructor, ...rest: unknown[]): unknown {
        if (typeof target !== "string") return (this.repos.get as (...args: unknown[]) => unknown)(target, ...rest);
        return this.byName(target as RowName);
    }

    private byName(name: RowName): RowValue {
        if (name === "repositoryManager") return this.inTxRepos;
        let row = this.scopedRows.get(name);
        if (row === undefined) {
            row = CoreContainer.openScoped(name, this.container, this.txConn) ?? CoreContainer.get(name);
            this.scopedRows.set(name, row);
        }
        return row as RowValue;
    }
}

/** 绑定调用方给的连接的范围容器（按行名取）：范围名单内的行用这条连接造/绑（按需现造、容器内缓存），其余行取总容器。 */
function connectionScope(conn: TdbcConnection): Pickup {
    const scopedRows = new Map<string, unknown>();
    const container: Pickup = {
        get: ((name: RowName) => {
            let row = scopedRows.get(name);
            if (row === undefined) {
                row = CoreContainer.openScoped(name, container, conn) ?? CoreContainer.get(name);
                scopedRows.set(name, row);
            }
            return row as RowValue;
        }) as Pickup["get"],
    };
    return container;
}

export const Transactional = {
    /** 唯一的事务入口：回调不许 throw，成败中断都写成返回 Outcome（四分支平级）；回调返回 completed 才提交；failed / cancelled / replaced 整体回滚且分支原样交还；回调里冒出的异常由本入口的 catch 收口。 */
    execute<T>(fn: (scope: TxScope) => Promise<Outcome<T>>): Promise<Outcome<T>> {
        return CoreContainer.get("conn").transaction(async tx => {
            // 编译期断言：TxScopeImpl.get 是 TxScope 两套重载的合流实现（运行时同一调用）。
            const outcome = await fn(new TxScopeImpl(tx) as TxScope);
            if (outcome.kind !== "completed") {
                // nm-throw: keep — 驱动事务只认抛错回滚（事务回调的返回值会被包装层无视），信号由入口的 catch 沿驱动包出的 cause 链解出，不漏给调用方
                throw new TxRollbackSignal(outcome);
            }
            return outcome;
        }).catch((cause: unknown): Outcome<T> => {
            // 驱动事务边界把回调异常包成 TdbcError（原错误挂 cause，better-sqlite3 connection.ts 的 wrapSqlite），沿链解包：先解回滚信号（非 completed 分支原样交还），再解 AppError 本体（ErrorGuards.unwrapTxDomainError 同款遍历：visited 防环），链上都没有才是基础设施失败，包 INFRA_UNEXPECTED_ERROR。
            const visited = new Set<unknown>();
            let cur: unknown = cause;
            let domain: AppError | undefined;
            while (typeof cur === "object" && cur !== null && !visited.has(cur)) {
                visited.add(cur);
                if (cur instanceof TxRollbackSignal) return (cur as TxRollbackSignal<T>).outcome;
                if (domain === undefined && AppErrorOps.is(cur)) domain = cur;
                cur = (cur as { cause?: unknown }).cause;
            }
            if (domain != null) return new Failed(domain);
            return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        });
    },

    /** 绑定调用方给的连接的范围容器（备份编排：导出主连接 / 导入链 live 与整库替换后的短命连接——都不是当代条目）：按行名取，范围名单内的行用这条连接造/绑（每次调用现造一份、容器内缓存），其余行取总容器。 */
    scoped(conn: TdbcConnection): Pickup {
        return connectionScope(conn);
    },
};
