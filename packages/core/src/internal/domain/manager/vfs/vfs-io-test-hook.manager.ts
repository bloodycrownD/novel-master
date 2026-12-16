/**
 * 导入链测试钩子类型合集（zip / 批量 / 角色卡三链共用）。
 *
 * @module domain/manager/vfs/vfs-io-test-hook
 */

import type { WorkplaceRepository } from "@/internal/domain/repository/workplace/port/workplace.port.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";

/** @internal 合并 zip / 批量 / 角色卡三组旧测试钩子；zip 与角色卡共用除 throwOnWriteLogical 外的字段。 */
export type VfsIoTestHook = {
    /** zip / 角色卡分片写故障注入（逐条路径；注入片强制走逐条以便命中） */
    readonly throwOnInsertLogical?: string;
    /** 批量 apply 通道故障注入 */
    readonly throwOnWriteLogical?: string;
    /** @internal 固定每片文件数：传了就每片恒为该值、不看实测耗时（需要确定片数的用例用） */
    readonly fixedShardSize?: number;
    /** @internal called immediately before deleteVfsPrefix in phase B */
    readonly onBeforeDeletePrefix?: () => void;
    /** @internal 快路径不可用注入：分片强制走逐条路径 */
    readonly disableFastPath?: boolean;
    /** @internal 快路径命中回调 */
    readonly onFastPath?: () => void;
    /**
   * @internal 替换事务内 workplace repo（故障注入：让补规则行语句真失败）。
   * 缺省时用 tx.get(SqliteWorkplaceRepository)。
   */
    readonly createWorkplaceRepo?: (tx: TxRepositories) => WorkplaceRepository;
};
