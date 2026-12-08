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
}

export interface UiPrefPort {
    create: (kkv: KkvService) => UiPrefStore;
    readEnumPref: <T extends string>(store: UiPrefStore | null | undefined, key: string, allowed: readonly T[], fallback: T) => Promise<T>;
    readBoolPref: (store: UiPrefStore | null | undefined, key: string, fallback: boolean) => Promise<boolean>;
    writeBoolPref: (store: UiPrefStore, key: string, value: boolean) => Promise<Result<void, Error>>;
    syncAppVersionForRichRender: (store: UiPrefStore, currentVersion: string) => Promise<Result<number, AppError>>;
}
