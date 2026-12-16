/**
 * 仓储基类：持有绑定当前连接（或事务连接）的模板对象。
 *
 * @module domain/repository/common/base.repository
 */

import type { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";

/** 子类经 this.tdbcTemplate 执行模板查询与写入口；仓储自己不持有连接，也不开事务。 */
export abstract class BaseRepository {
    constructor(protected readonly tdbcTemplate: TdbcTemplate) {}
}
