/**
 * 偏好存储管理器装配入口（原 api/factory/persistent-preferences 同文件入口）：
 * 归位 internal/bootstrap——core 内部 bootstrap 业务直调与偏好门面装配共用，
 * 不再从 api/factory 子树文件级转出。
 *
 * @module bootstrap/create-persistent-preferences-manager
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteKkvRepository } from "@/internal/domain/repo/kkv/impl/sqlite-kkv.repository.js";
import { DefaultKkvService } from "@/api/service/kkv/impl/kkv.service.js";
import { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";

/**
 * 构造偏好存储管理器（实现宿主；装配链与 bootstrap 业务直调共用本入口）。
 *
 * @param conn - Open connection after {@link NovelMasterBootstrap.init}
 */
// nm-style: keep-bare — bootstrap 装配线共用的偏好管理器工厂（单文件单函数）。
export function createPersistentPreferencesManager(conn: TdbcConnection): PersistentPreferencesManager {
    return new PersistentPreferencesManager(new DefaultKkvService(new SqliteKkvRepository(conn)));
}
