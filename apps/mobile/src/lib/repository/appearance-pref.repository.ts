/**
 * 外观偏好的唯一读写口（模块 `nm-mobile-ui`）：明暗、跟随系统、种子色。
 *
 * @module repository/appearance-pref.repository
 */
import {Result} from '@novel-master/core/errors';
import type {ThemeMode} from '@/ui/theme/tokens';
import {Scheme} from '@/ui/theme/scheme';
import {APP_UI_KEY_THEME, APP_UI_KEY_THEME_FOLLOW_SYSTEM, APP_UI_KEY_THEME_SEED_COLOR} from '@/storage/app-ui-keys';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';

export interface AppearancePref {
    mode: ThemeMode;
    followSystem: boolean;
    /** 未设置或非法时为 undefined，由调用方回退默认种子色。 */
    seedColor: string | undefined;
}

async function readRaw(appUi: AppUiPreferences, key: string): Promise<string | undefined> {
    const raw = await appUi.get(key);
    return raw.ok ? raw.value : undefined;
}

async function write(appUi: AppUiPreferences, key: string, value: string): Promise<Result<void, Error>> {
    try {
        await appUi.set(key, value);
        return Result.ok(undefined);
    } catch (error) {
        return Result.err(error instanceof Error ? error : new Error(String(error)));
    }
}

export const AppearancePrefRepository = {
    /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
    read: async (appUi: AppUiPreferences | null | undefined): Promise<AppearancePref> => {
        if (appUi == null) {
            return {mode: 'light', followSystem: false, seedColor: undefined};
        }
        const [mode, followSystem, seedColor] = await Promise.all([readRaw(appUi, APP_UI_KEY_THEME), readRaw(appUi, APP_UI_KEY_THEME_FOLLOW_SYSTEM), readRaw(appUi, APP_UI_KEY_THEME_SEED_COLOR)]);
        return {mode: mode === 'dark' ? 'dark' : 'light', followSystem: followSystem === 'true', seedColor: Scheme.normalizeSeedColor(seedColor)};
    },

    // nm-style: keep-public — spec：本文件是外观偏好的唯一读写口，键名与写入规则（布尔序列化、
    // 种子色 normalize、清空=空串）不得泄漏进 ThemeProvider；内联即破层。
    writeMode: (appUi: AppUiPreferences, mode: ThemeMode): Promise<Result<void, Error>> => write(appUi, APP_UI_KEY_THEME, mode),

    writeFollowSystem: (appUi: AppUiPreferences, next: boolean): Promise<Result<void, Error>> => write(appUi, APP_UI_KEY_THEME_FOLLOW_SYSTEM, next ? 'true' : 'false'),

    // nm-style: keep-public — 同 writeMode：偏好唯一读写口，normalize 规则住在这里不进 provider。
    writeSeedColor: (appUi: AppUiPreferences, seedColor: string): Promise<Result<void, Error>> => write(appUi, APP_UI_KEY_THEME_SEED_COLOR, Scheme.seedColorOrDefault(seedColor)),

    // nm-style: keep-public — 同上：KKV 口没有 delete，「空串即未设置」的规则只住在这里。
    /** KKV 口没有 delete：空串即「未设置」，读取时按非法值回退默认。 */
    clearSeedColor: (appUi: AppUiPreferences): Promise<Result<void, Error>> => write(appUi, APP_UI_KEY_THEME_SEED_COLOR, ''),
} as const;
