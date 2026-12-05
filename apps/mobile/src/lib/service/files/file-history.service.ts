/**
 * 文件历史的服务出口（变更点 38）：按绝对路径列版本序列与单文件还原，供
 * 文件历史屏（界面归 Step 15）经 service 互引消费。合并展示与墓碑还原语义都在
 * core 的 FileHistory，本层只做 runtime → conn 的装配隔离（界面层不触碰连接
 * 对象）；repository 层不加壳——core 入口已是 Result 通道，无 throw 收口与
 * 加工需求，1:1 转手 wrapper 按仓储纪律不落。
 */
import {type AppError, Result} from '@novel-master/core/errors';
import {FileHistory, type FileHistoryEntry} from '@novel-master/core/vfs';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

export namespace FileHistoryService {
    /** 列文件历史：version 升序即时间序，相邻同内容已合并，删除墓碑参与序列。 */
    // nm-style: keep-public — 文件服务出口：Step 15 的文件历史屏按依赖方向只经 service 互引，不直引 core 装配细节
    export async function list(p: {runtime: MobileNovelMasterRuntime; path: string}): Promise<Result<readonly FileHistoryEntry[], AppError>> {
        const listed = await FileHistory.listHistory(p.runtime.conn, p.path);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(listed.value);
    }

    /** 还原到指定版本；墓碑版本 = 恢复已删除文件。返回还原产生的新 head 版本号。 */
    // nm-style: keep-public — 同 list：文件历史屏的唯一还原出口
    export async function restoreToVersion(p: {runtime: MobileNovelMasterRuntime; path: string; version: number}): Promise<Result<{restoredVersion: number}, AppError>> {
        const restored = await FileHistory.restoreToVersion(p.runtime.conn, p.path, p.version);
        if (!restored.ok) {
            return Result.err(restored.error);
        }
        return Result.ok(restored.value);
    }
}
