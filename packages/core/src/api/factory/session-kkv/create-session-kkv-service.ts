/**
 * Session KKV 服务工厂。
 *
 * @module service/session-kkv/create-session-kkv-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";

/** Session KKV service 工厂集合。 */
export const SessionKkvServiceFactory = {
    /**
   * 创建基于 SQLite `session_kkv_entry` 的 {@link SessionKkvService}。
   *
   * 本体（端口适配器）落 repo/session-kkv/create-session-kkv-service（manager
   * 不能引 api/factory），manager 层消费方直调落点，本工厂保留单行转发。
   */
    create({ conn }: { readonly conn: TdbcConnection }): SessionKkvService {
        return createSessionKkvService(conn);
    },
} as const;
