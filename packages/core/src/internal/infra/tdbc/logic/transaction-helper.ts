/**
 * Transaction fallback shared by repositories and services.
 *
 * @module infra/tdbc/logic/transaction-helper
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import type { TdbcConnection } from "../ports/connection.port.js";

/**
 * 事务兜底与 Result 解包。
 */
export const TdbcTransaction = {
    /**
   * 无外层事务时开一个事务跑 `fn`；已经身处事务中则直接复用 `conn` 跑。
   *
   * 边界（务必保留，别"顺手"改成 try/finally 或吞错）：这个兜底**只**针对
   * `conn.transaction()` 入口抛出的 `NESTED_TRANSACTION`——三驱动契约里 tx 句柄的
   * `transaction()` 无条件 reject 且**不执行** `fn`（connection.port.ts:37），
   * 所以捕获后用 `fn(conn)` 直通是等价且安全的。若 `fn` 内部自己抛出同码错误，
   * 会被误判成「已在事务内」而重跑一遍，已执行的写操作将被重放。
   *
   * 错误按 name+code 判定而非 instanceof：driver 包经 `@novel-master/core/tdbc`
   * 引用错误类，与 core 内部相对路径引用在双编译产物（tsx 混跑 src/dist、多包
   * 打包）下不是同一构造器，instanceof 会漏判把嵌套事务错误穿透成未知失败；
   * TdbcError 的契约本来就是 typed codes。
   */
    async runInTransactionOrConn<T>(conn: TdbcConnection, fn: (tx: TdbcConnection) => Promise<T>): Promise<T> {
        try {
            return await conn.transaction(fn);
        } catch (error) {
            if (error instanceof Error && error.name === "TdbcError" && (error as { code?: unknown }).code === "NESTED_TRANSACTION") {
                return fn(conn);
            }
            throw error;
        }
    },

    /**
     * 事务回调 → Result 助手：事务回调内的已知失败走「抛错回滚」（{@link TdbcTransaction.unwrapOrRollback}
     * 升级为 throw 保住原子性），本成员直用 `conn.transaction` 开事务跑 `fn`，边界 catch 把域失败
     * 收进 `Result.err`（{@link ErrorGuards.unwrapTxDomainError} 沿 cause 链取 AppError 本体——
     * 过驱动事务边界后 AppError 被包进 TdbcError.cause）；非域异常（DB 故障等基础设施失败）包
     * INFRA_UNEXPECTED_ERROR 收进 Err。签名承诺 Result 的 delete 类方法用它，调用方零 try/catch。
   * 不附带 {@link TdbcTransaction.runInTransactionOrConn} 的嵌套兜底语义——调用点都在方法边界，
   * 无「已在事务中复用 conn」的分支需求。
   *
   * nm-style: keep-public — 两处生产调用（project.service 整树软删 + session.manager delete 事务体）：delete 类方法共用的事务边界→Result 收口，内联会在两处复刻 unwrapTxDomainError 解包。
   */
    async runForResult(conn: TdbcConnection, fn: (tx: TdbcConnection) => Promise<void>): Promise<Result<void, AppError>> {
        try {
            await conn.transaction(fn);
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        return Result.ok(undefined);
    },

    /**
   * 事务回调内的 `Result` 解包（门⑦白名单形态，总纲 §五例外 2）。
   *
   * better-sqlite3 / tdbc 的事务只认抛错回滚，事务回调内的已知失败必须
   * 升级为 throw 才能保住原子性（返回值会被事务包装层无视，留下半写状态）；
   * 解包字面集中在此处，调用方零 `throw x.error`。外层 catch 按 TdbcError
   * cause 解包还原业务错误码（既有链路不变）。
   */
    unwrapOrRollback<T>(r: Result<T, AppError>): T {
        if (!r.ok) {
            throw r.error;
        }
        return r.value;
    },
} as const;
