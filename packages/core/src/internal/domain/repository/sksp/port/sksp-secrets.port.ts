import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";

/** `sksp_secrets` 表仓储端口（数据库备份链的整表读 / 清空 / 快照写回；逐 ref 读写住驱动底座 BaseSqliteSecretStore）。 */
export interface SkspSecretsPort {
    /** 整表读出全量行（备份导出 dump 半边）。 */
    dumpBackupRows(): Promise<Result<Row[], AppError>>;
    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(alias?: string): Promise<Result<void, AppError>>;
    /** 快照行写回：列清单按 pragma 实测列与快照行键的交集渲染，行参数 batch 绑定。 */
    restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>>;
}
