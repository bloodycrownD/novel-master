/**
 * 手机本地偏好仓储的契约（KKV 模块 `nm-mobile-ui`）：通用键值原语、更新检查自动开关
 * 这类「键名即策略」的布尔读写、版本纪元。各业务域专用偏好的键名与落盘形状不在这里
 * （如更新域在 lib/service/updates）。实现见 ../impl/ui-pref.repository.ts。
 *
 * 读写口径：读失败（KKV 异常）与非法值一律回退默认值；`writeBoolPref` 写失败沿 Result 回传。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';

export interface UiPrefStore {
    get(key: string): Promise<Result<string | undefined, AppError>>;
    set(key: string, value: string): Promise<void>;
    listKeys(): Promise<string[]>;
    /** Reads an enum pref; missing/invalid values and KKV errors fall back. */
    readEnumPref<T extends string>(key: string, allowed: readonly T[], fallback: T): Promise<T>;
    /** Reads a `'true' | 'false'` pref; missing/invalid values and KKV errors fall back. */
    readBoolPref(key: string, fallback: boolean): Promise<boolean>;
    /** Persists a bool pref as `'true' | 'false'`；写失败沿 Result 回传（调用方按 !ok 做失败提示或回滚，吞掉会让持久化失败静默）。 */
    writeBoolPref(key: string, value: boolean): Promise<Result<void, Error>>;
    /**
     * Compares `currentVersion` to stored last-run version; on change increments epoch.
     * Call once after UI prefs are available at bootstrap.
     *
     * 失败通道（错误通道迁移四期）：读失败沿 `Result.err` 接力给 bootstrap——
     * 与旧异常通道同终端（bootstrap catch → 错误屏），不在仓储层吞成 0。
     */
    syncAppVersionForRichRender(currentVersion: string): Promise<Result<number, AppError>>;
}

export interface UiPrefPort {
    create: (kkv: KkvService) => UiPrefStore;
}
