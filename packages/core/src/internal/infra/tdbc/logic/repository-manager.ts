/**
 * 事务入口（项目删除方案 §1「事务入口：RepositoryManager」，按对象装配拍板②改成类无依赖
 * 构造参数：连接经取值属性在用的时候才取）。全应用一个实例（登记表内部行 `repos`），连接
 * 只有它认识：管理器经 `CoreInternal.get("repos")` 拿到它，开事务用 execute /
 * executeForResult，事务外取仓储用 get。事务回调里只许用回调给的 tx 取件（`tx.get`）——
 * 用外面的 get 会拿绑外连接的仓储再开一层事务，死锁；`TxRepositories` 只有 get，回调里
 * 再写 execute 在类型上写不出来。
 *
 * @module infra/tdbc/logic/repository-manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { TdbcConnection } from "../ports/connection.port.js";
import type { RepositoryConstructor, RepositoryManagerPort, RepositoryRestArgs, TxRepositories } from "../ports/repository-manager.port.js";

/** 事务入口 RepositoryManager（逻辑本体自项目删除方案 §1 定稿写法搬入；收口逻辑自 transaction-helper.ts 的 TdbcTransaction.runForResult 原样搬来）。 */
export class RepositoryManager implements RepositoryManagerPort {
    /** 连接只在用的时候才取（对象装配拍板②）：install 换代换了 conn 条目，下一次取值拿到的就是新连接。 */
    private get conn(): TdbcConnection {
        return CoreInternal.get("conn");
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

    execute<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<T> {
        return this.conn.transaction(tx => fn(this.scopedTo(tx)));
    }

    /** 成败收口自 transaction-helper.ts 的 TdbcTransaction.runForResult 原样搬来：事务回调内的已知失败沿 cause 链解包收进 Result.err，基础设施失败包 INFRA_UNEXPECTED_ERROR。 */
    async executeForResult<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<Result<T, AppError>> {
        try {
            return Result.ok(await this.execute(fn));
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
    }

    /** 两处调用：事务外 get 给当前连接造一套（换代重造），execute 给事务视图造一套（回调内缓存，只活到回调结束）。 */
    private scopedTo(owner: TdbcConnection): TxRepositories {
        const made = new Map<RepositoryConstructor, unknown>();
        return {
            get: (ctor, ...rest) => {
                if (rest.length > 0) return new ctor(owner, ...rest) as never;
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
