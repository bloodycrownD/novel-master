/**
 * 手机本地偏好的唯一读写口（模块 `nm-mobile-ui`）：通用键值原语、布尔读写、版本纪元。
 * 业务域专用偏好（如更新检查的 snooze / 已忽略版本）的键名与落盘形状在各域服务里。
 *
 * @module repository/ui-pref.repository
 */
import {AppErrorOps, AppError, Result} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';
import type {UiPrefPort, UiPrefStore} from '../port/ui-pref.port';
import {APP_UI_DEFAULTS, APP_UI_KKV_MODULE, APP_UI_KEY_LAST_RUN_VERSION, APP_UI_KEY_RICH_RENDER_EPOCH} from '../ui-pref/app-ui-keys';
import {AppLog} from '../../utils/app-log';

const log = AppLog.create('ui-pref');

export const UiPrefRepository: UiPrefPort = {
    /**
     * missing keys resolve to defaults then `undefined` for unknown keys.
     *
     * 失败通道（错误通道迁移四期）：`KKV_NOT_FOUND` 归一为默认值/`undefined`（Ok），
     * 其余已知失败走 `Result.err` 交给调用方接力——读路径 readEnumPref/readBoolPref
     * 失败回退默认值；写路径调用方保留可见失败。
     */
    create: (kkv: KkvService): UiPrefStore => {
        const defaults = APP_UI_DEFAULTS as Record<string, string>;
        const get = async (key: string): Promise<Result<string | undefined, AppError>> => {
            const raw = await kkv.get(APP_UI_KKV_MODULE, key);
            if (raw.ok) {
                return Result.ok(raw.value);
            }
            if (AppErrorOps.is(raw.error, 'KKV_NOT_FOUND')) {
                return Result.ok(key in defaults ? defaults[key] : undefined);
            }
            return Result.err(raw.error);
        };
        const set = (key: string, value: string): Promise<void> => kkv.set(APP_UI_KKV_MODULE, key, value);
        return {
            get,
            set,
            listKeys: () => kkv.listKeys(APP_UI_KKV_MODULE),
            /** Reads an enum pref; missing/invalid values and KKV errors fall back. */
            readEnumPref: async <T extends string>(key: string, allowed: readonly T[], fallback: T): Promise<T> => {
                // 读失败按未配置处理，回退默认值（错误通道迁移四期：get 走 Result）。
                const raw = await get(key);
                if (raw.ok && raw.value != null && (allowed as readonly string[]).includes(raw.value)) {
                    return raw.value as T;
                }
                return fallback;
            },
            /** Reads a `'true' | 'false'` pref; missing/invalid values and KKV errors fall back. */
            readBoolPref: async (key: string, fallback: boolean): Promise<boolean> => {
                const raw = await get(key);
                if (raw.ok && raw.value === 'true') {
                    return true;
                }
                if (raw.ok && raw.value === 'false') {
                    return false;
                }
                return fallback;
            },
            /** Persists a bool pref as `'true' | 'false'`；写失败沿 Result 回传（调用方按 !ok 做失败提示或回滚，吞掉会让持久化失败静默）。 */
            writeBoolPref: async (key: string, value: boolean): Promise<Result<void, Error>> => {
                try {
                    await set(key, value ? 'true' : 'false');
                    return Result.ok(undefined);
                } catch (error) {
                    log.warn(`write ${key} failed`, {error});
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
            // nm-style: keep-public — 仓储契约（UiPrefStore）成员，消费方经接口调用，单点调用是分层的代价
            syncAppVersionForRichRender: async (currentVersion: string): Promise<Result<number, AppError>> => {
                const lastRun = await get(APP_UI_KEY_LAST_RUN_VERSION);
                if (!lastRun.ok) return Result.err(lastRun.error);
                const storedEpoch = await get(APP_UI_KEY_RICH_RENDER_EPOCH);
                if (!storedEpoch.ok) return Result.err(storedEpoch.error);
                const parsedEpoch = Number.parseInt(storedEpoch.value ?? '0', 10);
                let epoch = Number.isNaN(parsedEpoch) ? 0 : parsedEpoch;

                if (lastRun.value !== currentVersion) {
                    epoch += 1;
                    await set(APP_UI_KEY_LAST_RUN_VERSION, currentVersion);
                    await set(APP_UI_KEY_RICH_RENDER_EPOCH, String(epoch));
                }

                return Result.ok(epoch);
            },
        };
    },
} as const;
