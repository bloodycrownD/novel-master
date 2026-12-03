/**
 * 明暗仲裁的唯一一处：`followSystem ? 系统明暗 : 手选明暗`；偏好经
 * lib/repository/appearance-pref.repository 读写。持久化失败只 warn，不冒泡、不回滚界面。
 */
import React, {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {useColorScheme} from 'react-native';
import {Result} from '@novel-master/core/errors';
import {useNovelMaster} from '@/runtime/novel-master-context';
import {Repositories} from '@/lib/repository/repositories';
import {Scheme} from '@/ui/theme/scheme';
import {ThemeContext, type PersistResult, type ThemeContextValue} from '@/ui/theme/ThemeContext';
import type {ThemeMode} from '@/ui/theme/tokens';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';

export function ThemeProvider({children}: {children: ReactNode}) {
    const system = useColorScheme();
    const {appUi} = useNovelMaster();
    const [manualMode, setManualMode] = useState<ThemeMode>('light');
    const [followSystem, setFollowSystemState] = useState(false);
    const [savedSeed, setSavedSeed] = useState<string | undefined>(undefined);
    const [previewSeed, setPreviewSeed] = useState<string | undefined>(undefined);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        if (!appUi) {
            setLoaded(false);
            return;
        }
        let cancelled = false;
        Repositories.get().appearancePref.read(appUi).then(pref => {
            if (cancelled) {
                return;
            }
            setManualMode(pref.mode);
            setFollowSystemState(pref.followSystem);
            setSavedSeed(pref.seedColor);
            setLoaded(true);
        });
        return () => {
            cancelled = true;
        };
    }, [appUi]);

    const persist = useCallback(async (write: (ui: AppUiPreferences) => Promise<PersistResult>): Promise<PersistResult> => {
        if (!appUi) {
            return Result.ok(undefined);
        }
        const saved = await write(appUi);
        if (!saved.ok) {
            // fire-and-forget 场景（如 void setMode(...)）下不冒泡成 unhandled rejection。
            console.warn('[ThemeProvider] persist theme mode failed:', saved.error);
        }
        return saved;
    }, [appUi]);

    const previewSeedColor = useCallback((seedColor: string) => {
        const next = Scheme.normalizeSeedColor(seedColor);
        if (next !== undefined) {
            setPreviewSeed(next);
        }
    }, []);

    const persistSeedColor = useCallback(async (seedColor: string): Promise<PersistResult> => {
        const next = Scheme.normalizeSeedColor(seedColor);
        if (next === undefined) {
            return Result.ok(undefined);
        }
        setSavedSeed(next);
        setPreviewSeed(undefined);
        return persist(ui => Repositories.get().appearancePref.writeSeedColor(ui, next));
    }, [persist]);

    const clearSeedColor = useCallback(async (): Promise<PersistResult> => {
        setSavedSeed(undefined);
        setPreviewSeed(undefined);
        return persist(ui => Repositories.get().appearancePref.clearSeedColor(ui));
    }, [persist]);

    const setFollowSystem = useCallback(async (next: boolean): Promise<PersistResult> => {
        setFollowSystemState(next);
        return persist(ui => Repositories.get().appearancePref.writeFollowSystem(ui, next));
    }, [persist]);

    const mode: ThemeMode = followSystem && (system === 'dark' || system === 'light') ? system : manualMode;

    const setMode = useCallback(async (next: ThemeMode): Promise<PersistResult> => {
        setManualMode(next);
        const saved = await persist(ui => Repositories.get().appearancePref.writeMode(ui, next));
        if (followSystem) {
            setFollowSystemState(false);
            await persist(ui => Repositories.get().appearancePref.writeFollowSystem(ui, false));
        }
        return saved;
    }, [followSystem, persist]);

    const seedColor = previewSeed ?? savedSeed ?? Scheme.DEFAULT_SEED_COLOR;
    const scheme = useMemo(() => Scheme.material(seedColor), [seedColor]);
    const tokens = useMemo(() => Scheme.tokens(scheme[mode]), [scheme, mode]);

    const value = useMemo<ThemeContextValue>(
        () => ({mode, manualMode, tokens, loaded, seedColor, scheme, followSystem, previewSeedColor, persistSeedColor, clearSeedColor, setFollowSystem, setMode}),
        [mode, manualMode, tokens, loaded, seedColor, scheme, followSystem, previewSeedColor, persistSeedColor, clearSeedColor, setFollowSystem, setMode],
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
