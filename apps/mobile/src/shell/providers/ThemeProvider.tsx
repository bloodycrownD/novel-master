/**
 * 明暗仲裁的唯一一处：`followSystem ? 系统明暗 : 手选明暗`；偏好经
 * lib/service/appearance 读写（provider 不直接碰仓储）。持久化失败只 warn，不冒泡、不回滚界面。
 */
import React, {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {useColorScheme} from 'react-native';
import {UnistylesRuntime} from 'react-native-unistyles';
import {Result} from '@novel-master/core/common';
import {useNovelMaster} from '@/components/app/novel-master-context';
import {Services} from '@/lib/service/registry';
import {Scheme} from '@/ui/theme/scheme';
import '@/ui/theme/unistyles';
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
        Services.get('appearance').read().then(pref => {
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

    // 服务登记表随 runtime 装配（setStatus('ready') 前 install）；加载 / 失败屏阶段
    // 回调静默返回 ok、不写盘，界面状态照常乐观更新（迁移前 appUi 为 null 的语义）。
    const persistWhenReady = useCallback(async (write: () => Promise<PersistResult>): Promise<PersistResult> => {
        if (status !== 'ready') {
            return Result.ok(undefined);
        }
        return write();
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
        return persistWhenReady(() => Services.get('appearance').persistSeedColor(seedColor));
    }, [persistWhenReady]);

    const clearSeedColor = useCallback(async (): Promise<PersistResult> => {
        setSavedSeed(undefined);
        setPreviewSeed(undefined);
        return persistWhenReady(() => Services.get('appearance').clearSeedColor());
    }, [persistWhenReady]);

    const setFollowSystem = useCallback(async (next: boolean): Promise<PersistResult> => {
        setFollowSystemState(next);
        return persistWhenReady(() => Services.get('appearance').setFollowSystem(next));
    }, [persistWhenReady]);

    // 明暗仲裁不依赖服务注册表：本 provider 在 runtime 装配完成前（加载 / 失败屏）就会渲染。
    const mode: ThemeMode = followSystem && (system === 'dark' || system === 'light') ? system : manualMode;

    const setMode = useCallback(async (next: ThemeMode): Promise<PersistResult> => {
        setManualMode(next);
        if (followSystem) {
            setFollowSystemState(false);
        }
        return persistWhenReady(() => Services.get('appearance').setMode(next, followSystem));
    }, [followSystem, persistWhenReady]);

    const seedColor = previewSeed ?? savedSeed ?? Scheme.DEFAULT_SEED_COLOR;
    const scheme = useMemo(() => Scheme.material(seedColor), [seedColor]);
    const tokens = useMemo(() => Scheme.tokens(scheme[mode]), [scheme, mode]);

    // Unistyles 侧同步（实验）：切主题名 + 原地喂整套 token，迁移到 unistyles 样式表的
    // 组件由库在原生侧重算样式、不经 React 重渲染；useTheme 消费方的行为不变。
    useEffect(() => {
        UnistylesRuntime.setTheme(mode);
        UnistylesRuntime.updateTheme('light', () => Scheme.tokens(scheme.light));
        UnistylesRuntime.updateTheme('dark', () => Scheme.tokens(scheme.dark));
    }, [mode, scheme]);

    const value = useMemo<ThemeContextValue>(
        () => ({mode, manualMode, tokens, loaded, seedColor, scheme, followSystem, previewSeedColor, persistSeedColor, clearSeedColor, setFollowSystem, setMode}),
        [mode, manualMode, tokens, loaded, seedColor, scheme, followSystem, previewSeedColor, persistSeedColor, clearSeedColor, setFollowSystem, setMode],
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
