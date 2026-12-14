/**
 * 外观偏好的唯一读写口（模块 `nm-mobile-ui`）：明暗、跟随系统、种子色。
 *
 * @module repository/appearance-pref.repository
 */
import {Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {AppearancePrefPort, AppearancePref} from '../port/appearance-pref.port';
import type {ThemeMode} from '@/ui/theme/tokens';
import {Scheme} from '@/ui/theme/scheme';
import {APP_UI_KEY_THEME, APP_UI_KEY_THEME_FOLLOW_SYSTEM, APP_UI_KEY_THEME_SEED_COLOR} from '../../ui-pref/app-ui-keys';
import type {UiPrefStore} from '../../ui-pref/port/ui-pref.port';

export type {AppearancePref};

export class AppearancePrefRepository implements AppearancePrefPort {
    /** UI 偏好仓储（登记行 uiPrefRepository）：调用时才查登记表，不攥本代实例。 */
    private get uiPref(): UiPrefStore {
        return Container.get('uiPrefRepository');
    }

    private async readRaw(key: string): Promise<string | undefined> {
        const raw = await this.uiPref.get(key);
        return raw.ok ? raw.value : undefined;
    }

    private async write(key: string, value: string): Promise<Result<void, Error>> {
        try {
            await this.uiPref.set(key, value);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
    }

    /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
    async read(): Promise<AppearancePref> {
        const [mode, followSystem, seedColor] = await Promise.all([this.readRaw(APP_UI_KEY_THEME), this.readRaw(APP_UI_KEY_THEME_FOLLOW_SYSTEM), this.readRaw(APP_UI_KEY_THEME_SEED_COLOR)]);
        return {mode: mode === 'dark' ? 'dark' : 'light', followSystem: followSystem === 'true', seedColor: Scheme.normalizeSeedColor(seedColor)};
    }

    // nm-style: keep-public — spec：本文件是外观偏好的唯一读写口，键名与写入规则（布尔序列化、
    // 种子色 normalize、清空=空串）不得泄漏进 ThemeProvider；内联即破层。
    writeMode(mode: ThemeMode): Promise<Result<void, Error>> {
        return this.write(APP_UI_KEY_THEME, mode);
    }

    writeFollowSystem(next: boolean): Promise<Result<void, Error>> {
        return this.write(APP_UI_KEY_THEME_FOLLOW_SYSTEM, next ? 'true' : 'false');
    }

    // nm-style: keep-public — 同 writeMode：偏好唯一读写口，normalize 规则住在这里不进 provider。
    writeSeedColor(seedColor: string): Promise<Result<void, Error>> {
        return this.write(APP_UI_KEY_THEME_SEED_COLOR, Scheme.seedColorOrDefault(seedColor));
    }

    // nm-style: keep-public — 同上：KKV 口没有 delete，「空串即未设置」的规则只住在这里。
    /** KKV 口没有 delete：空串即「未设置」，读取时按非法值回退默认。 */
    clearSeedColor(): Promise<Result<void, Error>> {
        return this.write(APP_UI_KEY_THEME_SEED_COLOR, '');
    }
}
