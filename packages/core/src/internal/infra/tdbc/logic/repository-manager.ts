/**
 * 事务入口（项目删除方案 §1「事务入口：RepositoryManager」，按对象装配拍板②改成类无依赖
 * 构造参数：连接经取值属性在用的时候才取）。全应用一个实例（登记表内部行 `repos`），连接
 * 只有它认识：管理器经 `CoreContainer.get("repos")` 拿到它，开事务用 execute，事务外取仓储
 * 用 get。事务回调里只许用回调给的 tx 取件（`tx.get`）——用外面的 get 会拿绑外连接的仓储
 * 再开一层事务，死锁；`TxRepositories` 只有 get，回调里再写 execute 在类型上写不出来。
 *
 * @module infra/tdbc/logic/repository-manager
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { ConnectionRepositories, RepositoryConstructor, RepositoryManagerPort, RepositoryRestArgs, TxRepositories } from "../ports/repository-manager.port.js";

/** 入口自用的回滚信号（不许漏到调用方）：驱动事务只认抛错回滚——事务回调的返回值会被事务包装层无视，非 completed 分支包在信号里抛出驱动 ROLLBACK；execute 的 catch 沿驱动包出来的 cause 链把信号解出，分支原样交还。 */
class TxRollbackSignal<T> extends Error {
    constructor(readonly outcome: Exclude<Outcome<T>, { readonly kind: "completed" }>) {
        super("tx-rollback");
    }
}

/** 事务入口 RepositoryManager（逻辑本体自项目删除方案 §1 定稿写法搬入；成败收口自 transaction-helper.ts 的 TdbcTransaction.runForResult 按 Outcome 形态搬来）。 */
export class RepositoryManager implements RepositoryManagerPort {
    /** 连接只在用的时候才取（对象装配拍板②）：install 换代换了 conn 条目，下一次取值拿到的就是新连接。 */
    private get conn(): TdbcConnection {
        return CoreContainer.get("conn");
    }

    /** 事务外那套取件口，连同造它时用的连接：get 发现当前连接不是它就整批重造（换代后旧仓储作废）。 */
    private outside?: { readonly conn: TdbcConnection; readonly repos: TxRepositories };

    get<C extends RepositoryConstructor>(ctor: C, ...rest: RepositoryRestArgs<C>): InstanceType<C> {
        const conn = this.conn;
        if (this.outside?.conn !== conn) {
            this.outside = { conn, repos: this.scopedTo(conn) };
        }
        return this.outside.repos.get(ctor, ...rest);
    }

    /** 唯一的事务入口：回调返回 completed 才提交；failed / cancelled / replaced 整体回滚且分支原样交还；回调里冒出的异常由本方法的 catch 收口（收口自 transaction-helper.ts 的 TdbcTransaction.runForResult 按 Outcome 形态搬来）。 */
    async execute<T>(fn: (repos: TxRepositories) => Promise<Outcome<T>>): Promise<Outcome<T>> {
        try {
            return await this.conn.transaction(async tx => {
                const outcome = await fn(this.scopedTo(tx));
                if (outcome.kind !== "completed") {
                    // nm-throw: keep — 驱动事务只认抛错回滚（事务回调的返回值会被包装层无视），信号由本方法的 catch 沿驱动包出的 cause 链解出，不漏给调用方
                    throw new TxRollbackSignal(outcome);
                }
                return outcome;
            });
        } catch (cause) {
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
            if (domain != null) return { kind: "failed", error: domain };
            return { kind: "failed", error: new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }) };
        }
    }

    /** 绑定调用方给的连接的取件口（备份编排：导出主连接 / 导入链 live 与整库替换后的短命连接——都不是当代条目，取件与开事务按这条连接走）。短命连接不留缓存，按仓储类每次现取；事务用驱动级回调（抛错回滚、正常返回提交），区别于当代连接上 Outcome 收口的 execute。 */
    scoped(conn: TdbcConnection): ConnectionRepositories {
        return {
            get: (ctor, ...rest) => {
                // 同 scopedTo.get 的 rest 桥接口径：条件类型展开直不过构造签名的 never[]，编译期断言，运行时同一调用。
                if (rest.length > 0) return new ctor(conn, ...(rest as unknown as never[])) as never;
                return new ctor(conn) as never;
            },
            runInTransaction: fn => conn.transaction(tx => fn(this.scopedTo(tx))),
        };
    }

    /** 两处调用：事务外 get 给当前连接造一套（换代重造），execute 给事务视图造一套（回调内缓存，只活到回调结束）。 */
    private scopedTo(owner: TdbcConnection): TxRepositories {
        const made = new Map<RepositoryConstructor, unknown>();
        return {
            get: (ctor, ...rest) => {
                // rest 是按该构造器自己的剩余参数表提取的（RepositoryRestArgs<C>），条件类型展开直不过构造签名的 never[]，按 TS 提示经 unknown 桥接（编译期断言，运行时同一调用）。
                if (rest.length > 0) return new ctor(owner, ...(rest as unknown as never[])) as never;
                let repo = made.get(ctor);
                if (repo === undefined) {
                    repo = new ctor(owner);
                    made.set(ctor, repo);
                }
                return repo as never;
            },
        };
    }
}
