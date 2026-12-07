/**
 * Schema migration 模块契约。
 *
 * @module bootstrap/schema-migrations/schema-migration.types
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";

/**
 * 迁移执行期的可选回调，只供测试注入（步骤计时、中途失败、强制杀进程）；生产调用方不传。
 * 走显式参数而不是模块级状态或 node:async_hooks：核心层同一份代码要在手机端打包运行。
 */
export interface SchemaMigrationHooks {
    /** 迁移体每步开头调用，step 形如 "9"。 */
    readonly onStep?: (step: string) => void;
}

/** 单条已登记 schema migration。 */
export interface SchemaMigration {
    readonly id: string;
    up(tx: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void>;
}
