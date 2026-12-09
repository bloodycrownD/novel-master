/**
 * 文件历史的服务实现（变更点 38）：按绝对路径列版本序列与单文件还原，供
 * 文件历史屏（界面归 Step 15）经 service 互引消费。合并展示与墓碑还原语义都在
 * core 的 FileHistory，本层只做登记行 → conn 的装配隔离（界面层不触碰连接
 * 对象，连接经 deps.conn 懒解析现取）；repository 层不加壳——core
 * 入口已是 Result 通道，无 throw 收口与加工需求，1:1 转手 wrapper 按仓储纪律不落。
 * 端口面见 `../port/file-history.port.ts`。
 */
import {type AppError, Result} from '@novel-master/core/common';
import {VfsRuntimeFactory} from '@novel-master/core/factory';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';
import type {FileHistoryService as FileHistoryPort, FileHistoryServiceDeps} from '../port/file-history.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createFileHistoryService(deps: FileHistoryServiceDeps): FileHistoryPort {
    return {
        /** 列文件历史：version 升序即时间序，相邻同内容已合并，删除墓碑参与序列。 */
        // nm-style: keep-public — 文件服务出口：Step 15 的文件历史屏按依赖方向只经 service 互引，不直引 core 装配细节
        async list(p: {path: string}): Promise<Result<readonly FileHistoryEntry[], AppError>> {
            const listed = await VfsRuntimeFactory.createFileHistory({conn: deps.conn}).listHistory(p.path);
            if (!listed.ok) {
                return Result.err(listed.error);
            }
            return Result.ok(listed.value);
        },

        /** 还原到指定版本；墓碑版本 = 恢复已删除文件。返回还原产生的新 head 版本号。 */
        // nm-style: keep-public — 同 list：文件历史屏的唯一还原出口
        async restoreToVersion(p: {path: string; version: number}): Promise<Result<{restoredVersion: number}, AppError>> {
            const restored = await VfsRuntimeFactory.createFileHistory({conn: deps.conn}).restoreToVersion(p.path, p.version);
            if (!restored.ok) {
                return Result.err(restored.error);
            }
            return Result.ok(restored.value);
        },
    };
}
