/**
 * 明暗仲裁的唯一一处：`followSystem ? 系统明暗 : 手选明暗`；偏好经
 * lib/service/appearance 读写（provider 不直接碰仓储）。持久化失败只 warn，不冒泡、不回滚界面。
 */
import React, {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {useColorScheme} from 'react-native';
import {useNovelMaster} from '@/runtime/novel-master-context';
import {Services} from '@/lib/service/services';
import {Scheme} from '@/ui/theme/scheme';
import {ThemeContext, type PersistResult, type ThemeContextValue} from '@/ui/theme/ThemeContext';
import type {ThemeMode} from '@/ui/theme/tokens';

export function ThemeProvider({children}: {children: ReactNode}) {
    const system = useColorScheme();
    const {status} = useNovelMaster();
    const [manualMode, setManualMode] = useState<ThemeMode>('light');
    const [followSystem, setFollowSystemState] = useState(false);
    const [savedSeed, setSavedSeed] = useState<string | undefined>(undefined);
    const [previewSeed, setPreviewSeed] = useState<string | undefined>(undefined);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        if (status !== 'ready') {
            setLoaded(false);
            return;
        }
        let cancelled = false;
        Services.get().appearance.read().then(pref => {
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
    }, [status]);

    const previewSeedColor = useCallback((seedColor: string) => {
        const next = Scheme.normalizeSeedColor(seedColor);
        if (next !== undefined) {
            setPreviewSeed(next);
        }
    }, []);

    const persistSeedColor = useCallback(async (seedColor: string): Promise<PersistResult> => {
        const next = Scheme.normalizeSeedColor(seedColor);
        if (next !== undefined) {
            setSavedSeed(next);
            setPreviewSeed(undefined);
        }
        return Services.get().appearance.persistSeedColor(seedColor);
    }, []);

    const clearSeedColor = useCallback(async (): Promise<PersistResult> => {
        setSavedSeed(undefined);
        setPreviewSeed(undefined);
        return Services.get().appearance.clearSeedColor();
    }, []);

    const setFollowSystem = useCallback(async (next: boolean): Promise<PersistResult> => {
        setFollowSystemState(next);
        return Services.get().appearance.setFollowSystem(next);
    }, []);

    // 明暗仲裁不依赖服务注册表：本 provider 在 runtime 装配完成前（加载 / 失败屏）就会渲染。
    const mode: ThemeMode = followSystem && (system === 'dark' || system === 'light') ? system : manualMode;

    const setMode = useCallback(async (next: ThemeMode): Promise<PersistResult> => {
        setManualMode(next);
        if (followSystem) {
            setFollowSystemState(false);
        }
        return Services.get().appearance.setMode(next, followSystem);
    }, [followSystem]);

    const seedColor = previewSeed ?? savedSeed ?? Scheme.DEFAULT_SEED_COLOR;
    const scheme = useMemo(() => Scheme.material(seedColor), [seedColor]);
    const tokens = useMemo(() => Scheme.tokens(scheme[mode]), [scheme, mode]);

    const value = useMemo<ThemeContextValue>(
        () => ({mode, manualMode, tokens, loaded, seedColor, scheme, followSystem, previewSeedColor, persistSeedColor, clearSeedColor, setFollowSystem, setMode}),
        [mode, manualMode, tokens, loaded, seedColor, scheme, followSystem, previewSeedColor, persistSeedColor, clearSeedColor, setFollowSystem, setMode],
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
