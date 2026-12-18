/**
 * SQLite 用量账本仓储。
 *
 * @module domain/repo/usage/sqlite-usage-record.repository
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { UsageRecordInsert } from "../../../model/usage/usage-record.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { UsageRecordPort } from "../port/usage-record.port.js";
import { UsageRecordSql } from "@/internal/generated/sql/usage/usage_record.mapper.generated.js";

/**
 * 基于 TDBC 模板的 `usage_record` 仓储。
 *
 * 只实现 INSERT：账本行只增不删（删除链不碰本表，接口层也不暴露删除口）。
 * 基类持有绑定当前连接（或事务连接）的模板——写入点与消息 INSERT 同事务落库时，
 * 仓储管理器按事务连接现造实例。
 */
export class SqliteUsageRecordRepository extends BaseRepository implements UsageRecordPort {
    async insert(record: UsageRecordInsert): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(UsageRecordSql.insert, { ...record });
        return Result.ok(undefined);
    }
}
