/**
 * Dynamic header overrides (chat subviews, stack dynamic titles).
 */
import React, {createContext, useCallback, useContext, useMemo, useState, type ReactNode} from 'react';
import type {ChatHeaderContext} from '../../lib/hooks/common/types';
import {useRoute} from '@react-navigation/native';

export interface HeaderOverride {
    title?: string;
    /** 头部与页面同底色、不画底边线（文件浏览器这类「只有卡片是白的」的页面）。 */
    blendWithPage?: boolean;
    showBack?: boolean;
    showMenu?: boolean;
    /** 自定义菜单 icon（如技能面板用列表管理 icon 区别于菜单汉堡）。 */
    menuIcon?: ReactNode;
    onBack?: () => void;
    onMenu?: () => void;
    /** 顶栏右侧的动作位（与标题同一行的「新建」按钮）；顶栏有菜单按钮时与它并排，多选态传 undefined 让位给空占位。 */
    action?: ReactNode;
    /**
     * 归属屏的 route key（useStackOverrideSetter 自动附加）：顶栏只取本屏 key 对应的那份。
     * 转场动画期间两个屏的 header 同时可见，若不区分会出现「?」/标题闪烁到另一个页面。
     * 缺省（旧调用方）是全局一份，对所有屏生效。
     */
    ownerRouteKey?: string;
}

interface HeaderContextValue {
    chat: ChatHeaderContext;
    setChat: (patch: Partial<ChatHeaderContext>) => void;
    /** 最近一次写入的 override（不带归属信息，给探针 / 调试用）；顶栏取自己那份请用 stackOverrideFor。 */
    stackOverride: HeaderOverride | undefined;
    setStackOverride: (override: HeaderOverride | undefined) => void;
    /**
     * 取某一屏的 override。栈里每一屏各存一份、互不覆盖：从详情页退回列表页时，
     * 详情页卸载只清掉它自己那份，列表页的（灰底顶栏 + 「新建」）还在。
     * 本屏没有自己那份时退回「无归属」那份（不经 useStackOverrideSetter、直接写 context 的旧调用方，全局生效）。
     */
    stackOverrideFor: (ownerRouteKey?: string) => HeaderOverride | undefined;
}

const GLOBAL_OWNER = '';

type OverrideStore = {entries: Record<string, HeaderOverride>; latest: HeaderOverride | undefined};

const EMPTY_STORE: OverrideStore = {entries: {}, latest: undefined};

const HeaderCtx = createContext<HeaderContextValue | undefined>(undefined);

/**
 * 只写不读的通道：写顶栏的页面不必订阅顶栏内容。若写入方同时是 HeaderCtx 的订阅者，会形成
 * 「写顶栏 → 上下文变化 → 页面重渲染 → 给出新的内联回调 / 元素 → 再写顶栏」的死循环
 * （真机报 Maximum update depth）。useStackOverrideSetter 只从这里取写入函数。
 */
const OverrideWriterCtx = createContext<Pick<HeaderContextValue, 'setStackOverride'> | undefined>(undefined);

export function HeaderProvider({children}: {children: ReactNode}) {
    const [chat, setChatState] = useState<ChatHeaderContext>({
        chatSubview: 'sessions',
        sessionListPanel: 'sessions',
    });
    const [store, setStore] = useState<OverrideStore>(EMPTY_STORE);

    const setChat = useCallback((patch: Partial<ChatHeaderContext>) => {
        setChatState(prev => ({...prev, ...patch}));
    }, []);

    const setStackOverride = useCallback((override: HeaderOverride | undefined) => {
        const key = override?.ownerRouteKey ?? GLOBAL_OWNER;
        setStore(prev => {
            if (prev.entries[key] === override && prev.latest === override) {
                return prev;
            }
            const entries = {...prev.entries};
            if (override == null) {
                delete entries[key];
            } else {
                entries[key] = override;
            }
            return {entries, latest: override};
        });
    }, []);

    const stackOverrideFor = useCallback((ownerRouteKey?: string) => store.entries[ownerRouteKey ?? GLOBAL_OWNER] ?? store.entries[GLOBAL_OWNER], [store]);

    const value = useMemo(() => ({chat, setChat, stackOverride: store.latest, setStackOverride, stackOverrideFor}), [chat, setChat, store, setStackOverride, stackOverrideFor]);
    const writer = useMemo(() => ({setStackOverride}), [setStackOverride]);

    return (
        <OverrideWriterCtx.Provider value={writer}>
            <HeaderCtx.Provider value={value}>{children}</HeaderCtx.Provider>
        </OverrideWriterCtx.Provider>
    );
}

export function useHeaderContext(): HeaderContextValue {
    const ctx = useContext(HeaderCtx);
    if (!ctx) {
        // nm-throw: keep — 本项目约定：hook 契约护栏，Provider 外调用属编程错误——渲染期 throw 中止本次渲染暴露装配错误（应用未挂 Error Boundary，dev 红屏兜底）
        throw new Error('useHeaderContext requires HeaderProvider');
    }
    return ctx;
}

/**
 * 屏级 stack override setter：自动附加当前屏的 route key 为 ownerRouteKey，
 * AppHeader 仅在归属屏应用（转场期间不再泄漏到相邻屏）。屏组件内使用。
 */
export function useStackOverrideSetter() {
    const writer = useContext(OverrideWriterCtx);
    if (!writer) {
        // nm-throw: keep — 本项目约定：hook 契约护栏，Provider 外调用属编程错误——渲染期 throw 中止本次渲染暴露装配错误（应用未挂 Error Boundary，dev 红屏兜底）
        throw new Error('useStackOverrideSetter requires HeaderProvider');
    }
    const {setStackOverride} = writer;
    const route = useRoute();
    return useCallback(
        (override: HeaderOverride | undefined) => {
            setStackOverride(override == null ? undefined : {...override, ownerRouteKey: route.key});
        },
        [setStackOverride, route.key],
    );
}
