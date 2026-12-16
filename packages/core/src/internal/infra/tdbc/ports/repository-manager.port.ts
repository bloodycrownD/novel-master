/**
 * 事务入口的类型约定（项目删除方案 §1「事务入口」）：`TxRepositories` 是按仓储类取件的
 * 取件口，只有 get——回调里想再开一层事务在类型上写不出来；`TxScope` 是 execute 回调
 * 收到的事务范围容器，按仓储类取合上按行名取；`RepositoryManagerPort` 是登记表内部行
 * repos 的形态（当代连接上的按类取件口）。开事务的 execute / scoped 本体在
 * `infra/tdbc/transactional.ts` 的 Transactional，不进容器。
 *
 * @module infra/tdbc/ports/repository-manager.port
 */

import type { Pickup } from "@/api/registry/core-container.js";
import type { TdbcTemplate } from "../logic/tdbc-template.js";

/** 能进本入口的仓储构造器：第一个参数收绑定连接（或事务连接）的模板；其余构造参数调用方跟在类后面传。 */
export type RepositoryConstructor = new (dependency: TdbcTemplate, ...rest: never[]) => unknown;

/** 仓储构造里除第一个参数（模板）外的其余参数。 */
export type RepositoryRestArgs<C extends RepositoryConstructor> = ConstructorParameters<C> extends [unknown, ...infer Rest] ? Rest : never;

/** 按仓储类取件的取件口。只有 get，没有 execute。 */
export interface TxRepositories {
    get<C extends RepositoryConstructor>(ctor: C, ...rest: RepositoryRestArgs<C>): InstanceType<C>;
}

/**
 * 事务范围容器：execute 回调收到的取件口 = 按仓储类取件（TxRepositories，给绑事务连接的
 * 仓储）合上取件容器（Pickup，按行名取）。按行名取时 repos 给事务内取件口，范围名单
 * 内的行（CORE_SCOPE_KEYS）给事务内实例（按需现造、回调内缓存），其余行给事务外实例。
 * 同样只有 get。
 */
export type TxScope = TxRepositories & Pickup;

/** 登记表内部行 repos 的形态：当代连接上的按类取件口。 */
export type RepositoryManagerPort = TxRepositories;

/**
 * 绑定指定连接的取件口（备份编排等「连接由调用方给」的场景——导出主连接、导入链的
 * live 连接与整库替换后的短命连接，这些都不是登记表的当代条目）。按仓储类每次现取、
 * 不留缓存（短命连接造过的仓储随连接作废，缓存没有意义）。
 */
export interface ConnectionRepositories {
    /** 按仓储类取绑定这条连接的实例；其余构造参数跟在类后面传（同 {@link TxRepositories.get}）。 */
    get<C extends RepositoryConstructor>(ctor: C, ...rest: RepositoryRestArgs<C>): InstanceType<C>;
    /** 在这条连接上开一个事务（驱动语义：回调抛错整体回滚、正常返回提交）：回调里给绑定事务视图的取件口，回调里只许用回调给的取——外面的绑回原连接，再开一层事务驱动直接拒。 */
    runInTransaction<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<T>;
}
