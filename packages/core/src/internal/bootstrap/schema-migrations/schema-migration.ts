/**
 * Schema migration 模块契约。
 *
 * @module bootstrap/schema-migrations/schema-migration
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { SecretCipher } from "@/api/driver/secret-cipher.js";

/**
 * 迁移执行期的可选回调，只供测试注入（步骤计时、中途失败、强制杀进程）；生产调用方不传。
 * 走显式参数而不是模块级状态或 node:async_hooks：核心层同一份代码要在手机端打包运行。
 */
export interface SchemaMigrationHooks {
    /** 迁移体每步开头调用，step 形如 "9"。 */
    readonly onStep?: (step: string) => void;
}

/** 迁移体可能用到的、应用在启动装配时才拿得到的东西。 */
export interface SchemaMigrationSecrets {
    /** 本平台的密钥加密零件：secret-v1 用它解开旧表的密文再按新方式加密。 */
    readonly secretCipher: SecretCipher;
}

/** 单条已登记 schema migration。 */
export interface SchemaMigration {
    readonly id: string;
    up(tx: TdbcConnection, hooks?: SchemaMigrationHooks, secrets?: SchemaMigrationSecrets): Promise<void>;
}
