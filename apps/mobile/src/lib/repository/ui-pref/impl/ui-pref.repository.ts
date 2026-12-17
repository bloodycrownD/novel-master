/**
 * 手机本地偏好的唯一读写口（模块 `nm-mobile-ui`）：通用键值原语、布尔读写、版本纪元。
 * 业务域专用偏好（如更新检查的 snooze / 已忽略版本）的键名与落盘形状在各域服务里。
 *
 * @module repository/ui-pref.repository
 */
import {AppErrorOps, AppError, Result} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {KkvService} from '@novel-master/core/service/kkv';
import type {UiPrefStore} from '../port/ui-pref.port';
import {APP_UI_DEFAULTS, APP_UI_KKV_MODULE, APP_UI_KEY_LAST_RUN_VERSION, APP_UI_KEY_RICH_RENDER_EPOCH} from '../app-ui-keys';
import {AppLog} from '../../../utils/app-log';

const log = AppLog.create('ui-pref');

/** missing keys resolve to defaults then `undefined` for unknown keys（键名→默认值表，与 KKV 无关的静态契约）。 */
const defaults = APP_UI_DEFAULTS as Record<string, string>;

export class UiPrefRepository implements UiPrefStore {
    /** core KKV 服务（核心行 kkv，conn 为本代连接）：调用时现取，每代行缓存换代后拿到新 store。 */
    private get KkvCoreService(): KkvService {
        return CoreServices.get('kkvService');
    }

    /**
     * missing keys resolve to defaults then `undefined` for unknown keys.
     *
     * 失败通道（错误通道迁移四期）：`KKV_NOT_FOUND` 归一为默认值/`undefined`（Ok），
     * 其余已知失败走 `Result.err` 交给调用方接力——读路径 readEnumPref/readBoolPref
     * 失败回退默认值；写路径调用方保留可见失败。
     */
    async get(key: string): Promise<Result<string | undefined, AppError>> {
        const raw = await this.KkvCoreService.get(APP_UI_KKV_MODULE, key);
        if (raw.ok) {
            return Result.ok(raw.value);
        }
        if (AppErrorOps.is(raw.error, 'KKV_NOT_FOUND')) {
            return Result.ok(key in defaults ? defaults[key] : undefined);
        }
        return Result.err(raw.error);
    }

    set(key: string, value: string): Promise<Result<void, AppError>> {
        return this.KkvCoreService.set(APP_UI_KKV_MODULE, key, value);
    }

    listKeys(): Promise<Result<string[], AppError>> {
        return this.KkvCoreService.listKeys(APP_UI_KKV_MODULE);
    }

    /** Reads an enum pref; missing/invalid values and KKV errors fall back. */
    async readEnumPref<T extends string>(key: string, allowed: readonly T[], fallback: T): Promise<T> {
        // 读失败按未配置处理，回退默认值（错误通道迁移四期：get 走 Result）。
        const raw = await this.get(key);
        if (raw.ok && raw.value != null && (allowed as readonly string[]).includes(raw.value)) {
            return raw.value as T;
        }
        return fallback;
    }

    /** Reads a `'true' | 'false'` pref; missing/invalid values and KKV errors fall back. */
    async readBoolPref(key: string, fallback: boolean): Promise<boolean> {
        const raw = await this.get(key);
        if (raw.ok && raw.value === 'true') {
            return true;
        }
        if (raw.ok && raw.value === 'false') {
            return false;
        }
        return fallback;
    }

    /** Persists a bool pref as `'true' | 'false'`；写失败沿 Result 回传（调用方按 !ok 做失败提示或回滚，吞掉会让持久化失败静默）。 */
    async writeBoolPref(key: string, value: boolean): Promise<Result<void, Error>> {
        const saved = await this.set(key, value ? 'true' : 'false');
        if (!saved.ok) {
            log.warn(`write ${key} failed`, {error: saved.error});
            return Result.err(saved.error);
        }
        return Result.ok(undefined);
    }

    /**
     * Compares `currentVersion` to stored last-run version; on change increments epoch.
     * Call once after UI prefs are available at bootstrap.
     *
     * 失败通道（错误通道迁移四期）：读失败沿 `Result.err` 接力给 bootstrap——
     * 与旧异常通道同终端（bootstrap catch → 错误屏），不在仓储层吞成 0。
     */
    // nm-style: keep-public — 仓储契约（UiPrefStore）成员，消费方经接口调用，单点调用是分层的代价
    async syncAppVersionForRichRender(currentVersion: string): Promise<Result<number, AppError>> {
        const lastRun = await this.get(APP_UI_KEY_LAST_RUN_VERSION);
        if (!lastRun.ok) {
            return Result.err(lastRun.error);
        }
        const storedEpoch = await this.get(APP_UI_KEY_RICH_RENDER_EPOCH);
        if (!storedEpoch.ok) {
            return Result.err(storedEpoch.error);
        }
        const parsedEpoch = Number.parseInt(storedEpoch.value ?? '0', 10);
        let epoch = Number.isNaN(parsedEpoch) ? 0 : parsedEpoch;

        if (lastRun.value !== currentVersion) {
            epoch += 1;
            const savedLastRun = await this.set(APP_UI_KEY_LAST_RUN_VERSION, currentVersion);
            if (!savedLastRun.ok) {
                return Result.err(savedLastRun.error);
            }
            const savedEpoch = await this.set(APP_UI_KEY_RICH_RENDER_EPOCH, String(epoch));
            if (!savedEpoch.ok) {
                return Result.err(savedEpoch.error);
            }
        }

        return Result.ok(epoch);
    }
}
