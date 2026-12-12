/**
 * 文件历史服务端口（变更点 38）：按绝对路径列版本序列与单文件还原，供
 * 文件历史屏（界面归 Step 15）经 service 互引消费。合并展示与墓碑还原语义都在
 * core 的 FileHistory，本端口只描述登记行 → fileHistoryRepo 仓储行的装配隔离
 * （界面层不触碰连接对象——conn 绑定在核心包 fileHistory 行，spec §3.2 #15）。
 * 实现住 `impl/file-history.service.ts`。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';

/** fileHistoryRepo 仓储行的类型镜像（core FileHistoryView 的方法面）：service-set.port 的行类型引用，impl 类已改为取值属性自取。 */
export interface FileHistoryServiceDeps {
    readonly fileHistoryRepo: {
        listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>>;
        restoreToVersion(path: string, version: number): Promise<Result<{restoredVersion: number}, AppError>>;
    };
}

export interface FileHistoryService {
    /** 列文件历史：version 升序即时间序，相邻同内容已合并，删除墓碑参与序列。 */
    // nm-style: keep-public — 文件服务出口：Step 15 的文件历史屏按依赖方向只经 service 互引，不直引 core 装配细节
    list(p: {path: string}): Promise<Result<readonly FileHistoryEntry[], AppError>>;
    /** 还原到指定版本；墓碑版本 = 恢复已删除文件。返回还原产生的新 head 版本号。 */
    // nm-style: keep-public — 同 list：文件历史屏的唯一还原出口
    restoreToVersion(p: {path: string; version: number}): Promise<Result<{restoredVersion: number}, AppError>>;
}
