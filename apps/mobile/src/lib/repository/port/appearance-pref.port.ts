/**
 * 外观偏好仓储的契约（模块 `nm-mobile-ui`：明暗、跟随系统、种子色），实现见 ../impl/appearance-pref.repository.ts。
 * 键名与写入规则（布尔序列化、种子色 normalize、清空=空串）只住在实现里，不进 ThemeProvider。
 */
import type {Result} from '@novel-master/core/errors';
import type {ThemeMode} from '@/ui/theme/tokens';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';

export interface AppearancePref {
    mode: ThemeMode;
    followSystem: boolean;
    /** 未设置或非法时为 undefined，由调用方回退默认种子色。 */
    seedColor: string | undefined;
}

export interface AppearancePrefPort {
    /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
    read: (appUi: AppUiPreferences | null | undefined) => Promise<AppearancePref>;
    writeMode: (appUi: AppUiPreferences, mode: ThemeMode) => Promise<Result<void, Error>>;
    writeFollowSystem: (appUi: AppUiPreferences, next: boolean) => Promise<Result<void, Error>>;
    writeSeedColor: (appUi: AppUiPreferences, seedColor: string) => Promise<Result<void, Error>>;
    /** KKV 口没有 delete：空串即「未设置」，读取时按非法值回退默认。 */
    clearSeedColor: (appUi: AppUiPreferences) => Promise<Result<void, Error>>;
}
