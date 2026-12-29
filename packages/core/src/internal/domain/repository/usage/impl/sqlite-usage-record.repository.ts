/**
 * SQLite 用量账本仓储。
 *
 * @module domain/repo/usage/sqlite-usage-record.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { UsageRecord } from "../../../model/usage/usage-record.js";
import { SessionUsageLastRequest } from "../../../model/chat/usage-stats.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { UsageRecordPort } from "../port/usage-record.port.js";
import { UsageRecordSql } from "@/internal/generated/sql/usage/usage_record.mapper.generated.js";

/**
 * 基于 TDBC 模板的 `usage_record` 仓储。
 *
 * 写只有 INSERT：账本行只增不删（删除链不碰本表，接口层也不暴露删除口）。
 * 基类持有绑定当前连接（或事务连接）的模板——写入点与消息 INSERT 同事务落库时，
 * 仓储管理器按事务连接现造实例。
 */
export class SqliteUsageRecordRepository extends BaseRepository implements UsageRecordPort {
    async insert(record: UsageRecord): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(UsageRecordSql.insert, { ...record });
        return Result.ok(undefined);
    }

    // nm-style: keep-public — UsageRecordPort 端口方法；生产经登记表行 usageRecordRepository 由用量统计服务调用，检查器看不见字符串键取件。
    async queryLatestBySessionId(sessionId: string): Promise<Result<SessionUsageLastRequest | null, AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageRecordSql.queryLatestBySessionId, { sessionId });
        return Result.ok(rows[0] == null ? null : new SessionUsageLastRequest(rows[0]));
    }

    async queryLatestWithModel(sessionId: string, modelName: string): Promise<Result<SessionUsageLastRequest | null, AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageRecordSql.queryLatestWithModel, { sessionId, modelName });
        return Result.ok(rows[0] == null ? null : new SessionUsageLastRequest(rows[0]));
    }
}
