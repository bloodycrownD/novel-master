/**
 * 主题 context：值面由应用根装配层（shell providers）的 ThemeProvider 仲裁后给出。
 */
import {createContext, useContext} from 'react';
import type {Result} from '@novel-master/core/common';
import type {MaterialScheme} from './scheme';
import type {ThemeMode, ThemeTokens} from './tokens';

export type PersistResult = Result<void, Error>;

export interface ThemeContextValue {
    mode: ThemeMode;
    /** 手选明暗（不含跟随系统仲裁）：聊天配置页的明暗分段控件按它回显。 */
    manualMode: ThemeMode;
    tokens: ThemeTokens;
    loaded: boolean;
    /** 当前生效的种子色（`#RRGGBB`，大写）：预览值 > 已保存值 > 默认绿色。 */
    seedColor: string;
    /** seedColor 对应的明暗两套 Material 配色（按种子色缓存）；paper 与导航主题都从这里取，不自己再算。 */
    scheme: MaterialScheme;
    followSystem: boolean;
    /** 只改内存，供取色页拖动预览；非法值忽略。 */
    previewSeedColor: (seedColor: string) => void;
    persistSeedColor: (seedColor: string) => Promise<PersistResult>;
    clearSeedColor: () => Promise<PersistResult>;
    setFollowSystem: (next: boolean) => Promise<PersistResult>;
    /** 设手选明暗并落盘；若当前跟随系统则顺带关闭跟随（手选生效的前提）。返回 mode 落盘的 Result。 */
    setMode: (next: ThemeMode) => Promise<PersistResult>;
}

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function useTheme(): ThemeContextValue {
    const ctx = useContext(ThemeContext);
    if (!ctx) {
        // nm-throw: keep — 本项目约定：hook 契约护栏，Provider 外调用属编程错误——渲染期 throw 中止本次渲染暴露装配错误（应用未挂 Error Boundary，dev 红屏兜底）
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return ctx;
}
