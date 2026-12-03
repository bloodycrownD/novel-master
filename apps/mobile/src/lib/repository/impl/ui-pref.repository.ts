/**
 * 手机本地偏好的唯一读写口（模块 `nm-mobile-ui`）：UI 偏好读写、更新偏好、版本纪元。
 *
 * @module repository/ui-pref.repository
 */
import type {UpdateCheckData} from '@novel-master/core/common';
import {AppErrorOps, AppError, Result} from '@novel-master/core/errors';
import type {KkvService} from '@novel-master/core/kkv';
import type {UiPrefPort, UiPrefStore} from '../port/ui-pref.port';
import {APP_UI_DEFAULTS, APP_UI_KKV_MODULE, APP_UI_KEY_LAST_RUN_VERSION, APP_UI_KEY_RICH_RENDER_EPOCH, APP_UI_KEY_UPDATES_DISMISSED_VERSION, APP_UI_KEY_UPDATES_LAST_CHECK_AT, APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION, APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, APP_UI_KEY_UPDATES_SNOOZE_UNTIL} from '../app-ui-keys';

/** 24h snooze window after user taps「今日不再提醒」. */
const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;

export const UiPrefRepository: UiPrefPort = {
    /**
     * missing keys resolve to defaults then `undefined` for unknown keys.
     *
     * 失败通道（错误通道迁移四期）：`KKV_NOT_FOUND` 归一为默认值/`undefined`（Ok），
     * 其余已知失败走 `Result.err` 交给调用方接力——读路径消费方
     * readEnumPref/readBoolPref 失败回退默认值；写路径调用方保留可见失败。
     */
    create: (kkv: KkvService): UiPrefStore => {
        const defaults = APP_UI_DEFAULTS as Record<string, string>;

        return {
            async get(key: string) {
                const raw = await kkv.get(APP_UI_KKV_MODULE, key);
                if (raw.ok) {
                    return Result.ok(raw.value);
                }
                if (AppErrorOps.is(raw.error, 'KKV_NOT_FOUND')) {
                    return Result.ok(key in defaults ? defaults[key] : undefined);
                }
                return Result.err(raw.error);
            },
            async set(key: string, value: string) {
                await kkv.set(APP_UI_KKV_MODULE, key, value);
            },
            async listKeys() {
                return kkv.listKeys(APP_UI_KKV_MODULE);
            },
        };
    },

    /** Reads an enum pref; missing/invalid values and KKV errors fall back. */
    readEnumPref: async <T extends string>(store: UiPrefStore | null | undefined, key: string, allowed: readonly T[], fallback: T): Promise<T> => {
        if (store == null) {
            return fallback;
        }
        // 读失败按未配置处理，回退默认值（错误通道迁移四期：get 走 Result）。
        const raw = await store.get(key);
        if (raw.ok && raw.value != null && (allowed as readonly string[]).includes(raw.value)) {
            return raw.value as T;
        }
        return fallback;
    },

    /** Reads a `'true' | 'false'` pref; missing/invalid values and KKV errors fall back. */
    readBoolPref: async (store: UiPrefStore | null | undefined, key: string, fallback: boolean): Promise<boolean> => {
        if (store == null) {
            return fallback;
        }
        const raw = await store.get(key);
        if (raw.ok && raw.value === 'true') {
            return true;
        }
        if (raw.ok && raw.value === 'false') {
            return false;
        }
        return fallback;
    },

    /** Persists a bool pref as `'true' | 'false'`；写失败沿 Result 回传（调用方按 !ok 做失败提示或回滚，吞掉会让持久化失败静默）。 */
    writeBoolPref: async (store: UiPrefStore, key: string, value: boolean): Promise<Result<void, Error>> => {
        try {
            await store.set(key, value ? 'true' : 'false');
            return Result.ok(undefined);
        } catch (error) {
            console.warn(`[app-ui-pref] write ${key} failed:`, error);
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
    },

    /**
     * Compares `currentVersion` to stored last-run version; on change increments epoch.
     * Call once after UI prefs are available at bootstrap.
     *
     * 失败通道（错误通道迁移四期）：读失败沿 `Result.err` 接力给 bootstrap——
     * 与旧异常通道同终端（bootstrap catch → 错误屏），不在仓储层吞成 0。
     */
// nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    syncAppVersionForRichRender: async (store: UiPrefStore, currentVersion: string): Promise<Result<number, AppError>> => {
        const lastRun = await store.get(APP_UI_KEY_LAST_RUN_VERSION);
        if (!lastRun.ok) return Result.err(lastRun.error);
        const storedEpoch = await store.get(APP_UI_KEY_RICH_RENDER_EPOCH);
        if (!storedEpoch.ok) return Result.err(storedEpoch.error);
        const parsedEpoch = Number.parseInt(storedEpoch.value ?? '0', 10);
        let epoch = Number.isNaN(parsedEpoch) ? 0 : parsedEpoch;

        if (lastRun.value !== currentVersion) {
            epoch += 1;
            await store.set(APP_UI_KEY_LAST_RUN_VERSION, currentVersion);
            await store.set(APP_UI_KEY_RICH_RENDER_EPOCH, String(epoch));
        }

        return Result.ok(epoch);
    },

// nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    readDismissedVersion: async (store: UiPrefStore): Promise<Result<string | undefined, AppError>> => {
        return store.get(APP_UI_KEY_UPDATES_DISMISSED_VERSION);
    },

    writeDismissedVersion: async (store: UiPrefStore, version: string): Promise<void> => {
        await store.set(APP_UI_KEY_UPDATES_DISMISSED_VERSION, version);
    },

// nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    readLastCheckStatus: async (store: UiPrefStore): Promise<Result<string | undefined, AppError>> => {
        return store.get(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS);
    },

// nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    readLastCheckRemoteVersion: async (store: UiPrefStore): Promise<Result<string | undefined, AppError>> => {
        return store.get(APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION);
    },

// nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    readSnoozeUntil: async (store: UiPrefStore): Promise<Result<string | undefined, AppError>> => {
        return store.get(APP_UI_KEY_UPDATES_SNOOZE_UNTIL);
    },

// nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    writeSnoozeUntil: async (store: UiPrefStore): Promise<void> => {
        const until = new Date(Date.now() + UPDATE_SNOOZE_MS).toISOString();
        await store.set(APP_UI_KEY_UPDATES_SNOOZE_UNTIL, until);
    },

    /** Persists successful check metadata (updates lastCheckAt for About page). */
    persistUpdateCheckResult: async (store: UiPrefStore, data: UpdateCheckData): Promise<void> => {
        const now = new Date().toISOString();
        await store.set(APP_UI_KEY_UPDATES_LAST_CHECK_AT, now);
        await store.set(APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION, data.remoteVersion);
        await store.set(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, data.status === 'update-available' ? 'available' : 'up-to-date');
    },

    /** Persists failed check status (lastCheckAt unchanged). */
    persistFailedUpdateCheck: async (store: UiPrefStore): Promise<void> => {
        await store.set(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'error');
    },
} as const;
