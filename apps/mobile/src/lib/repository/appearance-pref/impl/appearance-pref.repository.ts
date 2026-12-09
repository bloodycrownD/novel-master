/**
 * 外观偏好的唯一读写口（模块 `nm-mobile-ui`）：明暗、跟随系统、种子色。
 *
 * @module repository/appearance-pref.repository
 */
import {Result} from '@novel-master/core/common';
import type {AppearancePrefDeps, AppearancePrefPort, AppearancePref} from '../port/appearance-pref.port';
import type {ThemeMode} from '@/ui/theme/tokens';
import {Scheme} from '@/ui/theme/scheme';
import {APP_UI_KEY_THEME, APP_UI_KEY_THEME_FOLLOW_SYSTEM, APP_UI_KEY_THEME_SEED_COLOR} from '../../ui-pref/app-ui-keys';

export type {AppearancePref};

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createAppearancePrefRepository(deps: AppearancePrefDeps): AppearancePrefPort {
    const readRaw = async (key: string): Promise<string | undefined> => {
        const raw = await deps.uiPref.get(key);
        return raw.ok ? raw.value : undefined;
    };
    const write = async (key: string, value: string): Promise<Result<void, Error>> => {
        try {
            await deps.uiPref.set(key, value);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
    };
    return {
        /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
        read: async (): Promise<AppearancePref> => {
            const [mode, followSystem, seedColor] = await Promise.all([readRaw(APP_UI_KEY_THEME), readRaw(APP_UI_KEY_THEME_FOLLOW_SYSTEM), readRaw(APP_UI_KEY_THEME_SEED_COLOR)]);
            return {mode: mode === 'dark' ? 'dark' : 'light', followSystem: followSystem === 'true', seedColor: Scheme.normalizeSeedColor(seedColor)};
        },

        // nm-style: keep-public — spec：本文件是外观偏好的唯一读写口，键名与写入规则（布尔序列化、
        // 种子色 normalize、清空=空串）不得泄漏进 ThemeProvider；内联即破层。
        writeMode: (mode: ThemeMode): Promise<Result<void, Error>> => write(APP_UI_KEY_THEME, mode),

        writeFollowSystem: (next: boolean): Promise<Result<void, Error>> => write(APP_UI_KEY_THEME_FOLLOW_SYSTEM, next ? 'true' : 'false'),

        // nm-style: keep-public — 同 writeMode：偏好唯一读写口，normalize 规则住在这里不进 provider。
        writeSeedColor: (seedColor: string): Promise<Result<void, Error>> => write(APP_UI_KEY_THEME_SEED_COLOR, Scheme.seedColorOrDefault(seedColor)),

        // nm-style: keep-public — 同上：KKV 口没有 delete，「空串即未设置」的规则只住在这里。
        /** KKV 口没有 delete：空串即「未设置」，读取时按非法值回退默认。 */
        clearSeedColor: (): Promise<Result<void, Error>> => write(APP_UI_KEY_THEME_SEED_COLOR, ''),
    };
}
