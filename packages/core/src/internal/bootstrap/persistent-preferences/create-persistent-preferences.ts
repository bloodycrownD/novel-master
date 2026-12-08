/**
 * {@link PersistentPreferences} factory.
 *
 * @module service/persistent-preferences/create-persistent-preferences
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { createKkvService } from "@/internal/bootstrap/kkv/create-kkv-service.js";
import { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import { DefaultPersistentPreferences } from "@/api/service/persistent-preferences/impl/persistent-preferences.service.js";
import type { PersistentPreferences } from "@/api/service/persistent-preferences/port/persistent-preferences.port.js";

/**
 * 构造偏好存储管理器（实现宿主；装配链与 bootstrap 业务直调共用本入口）。
 *
 * @param conn - Open connection after {@link NovelMasterBootstrap.bootstrap}
 */
// nm-style: keep-bare — 裁定六落点：bootstrap 业务直调（novel-master-bootstrap 取偏好）与门面装配共用本入口；同文件 createPersistentPreferences 同款豁免（单文件双装配入口）。
export function createPersistentPreferencesManager(conn: TdbcConnection): PersistentPreferencesManager {
    return new PersistentPreferencesManager(createKkvService(conn));
}

/**
 * Creates preference storage on `nm-preferences`.
 *
 * @param conn - Open connection after {@link NovelMasterBootstrap.bootstrap}
 *
 * nm-style: keep-bare — 三端 runtime 装配线共用的偏好存储工厂（单文件单函数），p23 重复组与 p24 主体桶均不在收口范围。
 */
export function createPersistentPreferences(conn: TdbcConnection): PersistentPreferences {
    return new DefaultPersistentPreferences(createPersistentPreferencesManager(conn));
}
