/**
 * 事务入口端口（项目删除方案 §1「事务入口：RepositoryManager」）：管理器开事务与
 * 取仓储的唯一通道。`TxRepositories` 是事务内取件口，只有 get——回调里想再开一层
 * 事务在类型上写不出来；`RepositoryManagerPort` 在它上面加 execute（回调返回
 * Outcome、入口返回同一个 Outcome），是管理器经内部行 repos 取到的形态。
 *
 * @module infra/tdbc/ports/repository-manager.port
 */

import type { Outcome } from "@/api/common/errors/outcome.js";
import type { TdbcConnection } from "./connection.port.js";

/** 能进本入口的仓储构造器：第一个参数是连接，由取件口给；其余构造参数调用方跟在类后面传。 */
export type RepositoryConstructor = new (conn: TdbcConnection, ...rest: never[]) => unknown;

/** 仓储构造里除连接外的其余参数。 */
export type RepositoryRestArgs<C extends RepositoryConstructor> = ConstructorParameters<C> extends [TdbcConnection, ...infer Rest] ? Rest : never;

/** 事务内取件口。只有 get，没有 execute，回调里想再开一层事务在类型上写不出来。 */
export interface TxRepositories {
    get<C extends RepositoryConstructor>(ctor: C, ...rest: RepositoryRestArgs<C>): InstanceType<C>;
}

export interface RepositoryManagerPort extends TxRepositories {
    /** 唯一的事务入口：回调不许 throw，成败中断都写成返回 Outcome（四分支平级）；回调返回 completed 才提交，其余分支整体回滚且原样交还，回调里冒出的异常由入口收成 failed。 */
    execute<T>(fn: (repos: TxRepositories) => Promise<Outcome<T>>): Promise<Outcome<T>>;
}
