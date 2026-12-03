/**
 * 手机本地偏好仓储的契约（KKV 模块 `nm-mobile-ui`）：UI 偏好的读写、更新偏好、版本纪元。
 * 实现见 ../impl/ui-pref.repository.ts。
 *
 * 读写口径：读失败（KKV 异常）与非法值一律回退默认值；`writeBoolPref` 写失败沿 Result 回传，
 * 更新偏好的写方法保持 reject（现状，见迁移方案 §4.3）。
 */
import type {UpdateCheckData} from '@novel-master/core/common';
import type {AppError, Result} from '@novel-master/core/errors';
import type {KkvService} from '@novel-master/core/kkv';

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
    readDismissedVersion: (store: UiPrefStore) => Promise<Result<string | undefined, AppError>>;
    writeDismissedVersion: (store: UiPrefStore, version: string) => Promise<void>;
    readLastCheckStatus: (store: UiPrefStore) => Promise<Result<string | undefined, AppError>>;
    readLastCheckRemoteVersion: (store: UiPrefStore) => Promise<Result<string | undefined, AppError>>;
    readSnoozeUntil: (store: UiPrefStore) => Promise<Result<string | undefined, AppError>>;
    writeSnoozeUntil: (store: UiPrefStore) => Promise<void>;
    persistUpdateCheckResult: (store: UiPrefStore, data: UpdateCheckData) => Promise<void>;
    persistFailedUpdateCheck: (store: UiPrefStore) => Promise<void>;
}
