/**
 * Single SQLite connection for mobile (VFS + secrets share one DB).
 */
import {AppState} from 'react-native';
import {NovelMasterBootstrap} from '@novel-master/core';
import {TdbcOpen} from '@novel-master/core/common';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import {AppError, Result} from '@novel-master/core/common';
import {OpSqliteNativeRegister} from '@novel-master/tdbc-driver-op-sqlite/native';
import {MobileSecretCipher} from '@/lib/utils/mobile-secret-cipher';
import {MOBILE_TDBC_URL} from './constants';
import {MobileDatabaseFilePath} from './db-file-path';
import {AppLog} from '../../utils/app-log';

const log = AppLog.create('db');

/** 单例连接槽（模块内 holder，对象管理）：共享连接、初始化中的 Promise 与导入换库闸门。 */
const connectionSlot = {
    conn: undefined as TdbcConnection | undefined,
    initPromise: undefined as Promise<TdbcConnection> | undefined,
    /** 导入换库期间的闸门（undefined = 放行）：置位时 getMobileConnection 等待，不重新 open。 */
    reopenGate: undefined as Promise<void> | undefined,
    /** 解除 reopenGate 的 resolve 柄（与 reopenGate 同生共死，收进槽内避免模块顶层 let）。 */
    releaseGate: undefined as (() => void) | undefined,
};

export const MobileDb = {
    /**
   * 打印错误及其 cause 链（最多 5 层）：驱动层的 TdbcError 会把原始错误
   * （JSI 异常、路径不可写、disk I/O error 等）包在 cause 里，UI 只显示主文案。
   */
    logCauseChain: (label: string, err: unknown): void => {
        log.error(`${label} 失败`, {error: err});
        let cause: unknown = err instanceof Error ? err.cause : undefined;
        let depth = 0;
        while (cause && depth < 5) {
            log.error(`${label} cause[${depth}]`, {error: cause});
            cause = cause instanceof Error ? cause.cause : undefined;
            depth++;
        }
    },

    /**
   * 注册移动端 op-sqlite 驱动——移动端装配的**唯一入口**。
   *
   * 注入后台探测：RN 后台 JS 定时器停摆，事务内 setTimeout(0) 量子
   * 让步会让事务挂死到回前台；AppState.currentState 由原生生命周期
   * 驱动（不经 Choreographer），后台时驱动层跳过让步连续执行、回前台
   * 自动恢复。探测函数在 app 层注入，驱动包保持零依赖。
   *
   * 驱动注册表是 last-wins：任何其它地方再调一次无参的
   * `OpSqliteNativeRegister.register()` 都会把这里的带参版本覆盖掉、静默丢掉
   * 后台探测。因此 app 层所有需要打开 op-sqlite 连接的入口
   * （如 db-backup 的服务商表恢复短连接）都必须调本函数。
   */
    registerMobileOpSqliteDriver: (): void => {
        OpSqliteNativeRegister.register(undefined, () => AppState.currentState === 'background');
    },

    /** 首次 open 的业务体：注册驱动 → TdbcOpen → bootstrap → 缓存路径；initPromise 槽位保证并发只跑一次。 */
    openConnection: async (): Promise<TdbcConnection> => {
        MobileDb.registerMobileOpSqliteDriver();
        let c: TdbcConnection;
        try {
            c = await TdbcOpen.open(MOBILE_TDBC_URL, {driver: 'op-sqlite'});
        } catch (openErr: unknown) {
            MobileDb.logCauseChain('open', openErr);
            // nm-throw: keep — 与 core tdbc 驱动层的边界：TdbcOpen.open（op-sqlite）失败只以 throw 报错（core 驱动契约，无 Result 通道）；本层补 cause 链日志后原样透传，由调用方（bootstrap catch / 备份回滚 catch）统一收口
            throw openErr;
        }
        try {
            const secretCipher = MobileSecretCipher.get();
            if (!secretCipher.ok) {
                throw secretCipher.error;
            }
            await NovelMasterBootstrap.init(c, undefined, {secretCipher: secretCipher.value});
        } catch (bootErr: unknown) {
            MobileDb.logCauseChain('bootstrap', bootErr);
            // 此时 connectionSlot.conn 还没赋值，MobileDb.closeMobileConnection() 里的 connectionSlot.conn?.close()
            // 关不到这条连接；不在这里手动 close，局部变量 c 持有的已打开连接
            // 会随 throw 一起丢弃，文件句柄和 WAL 锁随之泄漏——Android 上重试
            // 重新 open 同一个库时，新旧连接可能互相锁死。close 本身失败不掩盖
            // 原始的 bootstrap 错误，所以吞掉它的异常。
            await c.close().catch(() => {});
            // nm-throw: keep — 与 core 装配层的边界：NovelMasterBootstrap.init 失败只以 throw 报错（core 装配契约，无 Result 通道）；本层补 cause 链日志并关掉已打开的连接后原样透传，由调用方（bootstrap catch / 备份回滚 catch）统一收口
            throw bootErr;
        }
        await MobileDatabaseFilePath.probeAndCache();
        connectionSlot.conn = c;
        return c;
    },

    /** Opens (once) the app DB with core bootstrap and the mobile secret cipher. */
    getMobileConnection: async (): Promise<TdbcConnection> => {
        if (connectionSlot.conn) {
            return connectionSlot.conn;
        }
        if (connectionSlot.reopenGate) {
            await connectionSlot.reopenGate;
            return MobileDb.getMobileConnection();
        }
        if (!connectionSlot.initPromise) {
            connectionSlot.initPromise = MobileDb.openConnection();
        }
        return connectionSlot.initPromise;
    },

    // nm-style: keep-public — 闸门置位/解除必须成对使用（db-backup 导入的 pause → close → cp → resume），
    // 内联会把 reopenGate/releaseGate 这对模块级状态搬进 service；导入测试锁这对 API 的时序。
    /**
     * 导入换库前置位：关连接到覆盖完成之间，任何取连接的调用都挂起而不是重新 open——
     * 重新打开的连接会在主文件被覆盖后继续使用即将被删的 -wal/-shm。
     */
    pauseReopen: (): void => {
        if (connectionSlot.reopenGate) return;
        connectionSlot.reopenGate = new Promise<void>((resolve) => {
            connectionSlot.releaseGate = resolve;
        });
    },

    // nm-style: keep-public — 同 pauseReopen：置位/解除成对的闸门 API，内联会把模块级闸门状态搬进 service。
    /** 解除 pauseReopen；挂起的取连接调用随后照常 open 新库。 */
    resumeReopen: (): void => {
        connectionSlot.reopenGate = undefined;
        connectionSlot.releaseGate?.();
        connectionSlot.releaseGate = undefined;
    },

    /** Closes the shared connection and clears init state. */
    closeMobileConnection: async (): Promise<void> => {
        await connectionSlot.conn?.close();
        connectionSlot.conn = undefined;
        connectionSlot.initPromise = undefined;
        MobileDatabaseFilePath.clearCache();
    },

    /** WAL checkpoint before file-level copy (export backup)；`busy != 0` 表示有读事务挡住、WAL 没截断，拷贝会缺数据。 */
    checkpointMobileDatabase: async (connection: TdbcConnection): Promise<Result<void, AppError>> => {
        const rows = await connection.query<{busy: number}>('PRAGMA wal_checkpoint(TRUNCATE)');
        if (rows[0]?.busy !== 0) {
            return Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: '数据库导出失败：有其他操作正在读取数据库，WAL 未截断，请稍后重试'}));
        }
        return Result.ok(undefined);
    },
} as const;
