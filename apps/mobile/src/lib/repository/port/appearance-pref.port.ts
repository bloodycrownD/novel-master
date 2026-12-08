/**
 * 外观偏好仓储的契约（模块 `nm-mobile-ui`：明暗、跟随系统、种子色），实现见 ../impl/appearance-pref.repository.ts。
 * 键名与写入规则（布尔序列化、种子色 normalize、清空=空串）只住在实现里，不进 ThemeProvider。
 */
import type {Result} from '@novel-master/core/common';
import type {ThemeMode} from '@/ui/theme/tokens';
import type {UiPrefStore} from './ui-pref.port';

export interface AppearancePref {
    mode: ThemeMode;
    followSystem: boolean;
    /** 未设置或非法时为 undefined，由调用方回退默认种子色。 */
    seedColor: string | undefined;
}

export interface AppearancePrefPort {
    /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
    read: (store: UiPrefStore | null | undefined) => Promise<AppearancePref>;
    writeMode: (store: UiPrefStore, mode: ThemeMode) => Promise<Result<void, Error>>;
    writeFollowSystem: (store: UiPrefStore, next: boolean) => Promise<Result<void, Error>>;
    writeSeedColor: (store: UiPrefStore, seedColor: string) => Promise<Result<void, Error>>;
    /** KKV 口没有 delete：空串即「未设置」，读取时按非法值回退默认。 */
    clearSeedColor: (store: UiPrefStore) => Promise<Result<void, Error>>;
}
