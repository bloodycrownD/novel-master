/**
 * {@link PersistentPreferences} factory.
 *
 * @module service/persistent-preferences/create-persistent-preferences
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { createPersistentPreferencesManager } from "@/internal/bootstrap/create-persistent-preferences-manager.js";
import { DefaultPersistentPreferences } from "@/api/service/persistent-preferences/impl/persistent-preferences.service.js";
import type { PersistentPreferences } from "@/api/service/persistent-preferences/port/persistent-preferences.port.js";

/**
 * Creates preference storage on `nm-preferences`.
 *
 * @param conn - Open connection after {@link NovelMasterBootstrap.init}
 *
 * nm-style: keep-bare — 三端 runtime 装配线共用的偏好存储工厂（单文件单函数），p23 重复组与 p24 主体桶均不在收口范围。
 */
export function createPersistentPreferences({ conn }: { readonly conn: TdbcConnection }): PersistentPreferences {
    return new DefaultPersistentPreferences(createPersistentPreferencesManager(conn));
}
