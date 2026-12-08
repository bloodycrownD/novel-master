/**
 * 云同步租约锁：有效判定、抢占与续租。
 *
 * @module infra/cloud-sync/logic/lock
 */

import type { CloudSyncLock } from "../model/cloud-sync-status.js";

/** 默认租约时长（秒） */
export const DEFAULT_LEASE_SECONDS = 900;

/**
 * 云同步租约锁判定与租约构建。
 */
export const CloudSyncLease = {
    /**
   * 锁是否仍有效：`lock != null` 且 `expiresAt` 未过期。
   */
    isEffective(lock: CloudSyncLock | null): boolean {
        if (lock == null) {
            return false;
        }
        return Date.parse(lock.expiresAt) > Date.now();
    },

    /**
   * 当前设备是否可抢占锁：无有效锁，或有效锁持有人为本机。
   */
    canAcquire(lock: CloudSyncLock | null, deviceId: string): boolean {
        if (!CloudSyncLease.isEffective(lock)) {
            return true;
        }
        return lock!.holderDeviceId === deviceId;
    },

    /**
   * 为本机构建新租约锁。
   */
    build(deviceId: string, leaseSeconds: number = DEFAULT_LEASE_SECONDS): CloudSyncLock {
        const now = Date.now();
        return {
            holderDeviceId: deviceId,
            acquiredAt: new Date(now).toISOString(),
            expiresAt: new Date(now + leaseSeconds * 1000).toISOString(),
        };
    },

    /**
   * 续租：保留持有人与获取时间，将 `expiresAt` 延长至当前时刻 + `leaseSeconds`。
   */
    // nm-style: keep-public — CloudSyncLock 租约不变量的唯一推进操作（holderDeviceId/acquiredAt 不可变、仅 expiresAt 延长）；lock.test.ts 锁定「续租不重置获取时间」这条审计不变量，内联进 coordinator 上传续租点后该不变量失去独立断言面。
    renew(lock: CloudSyncLock, leaseSeconds: number = DEFAULT_LEASE_SECONDS): CloudSyncLock {
        return {
            holderDeviceId: lock.holderDeviceId,
            acquiredAt: lock.acquiredAt,
            expiresAt: new Date(Date.now() + leaseSeconds * 1000).toISOString(),
        };
    },
} as const;
