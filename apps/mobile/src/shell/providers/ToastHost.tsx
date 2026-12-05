/**
 * 全 app 共用的提示卡片：浮在顶部标题栏下方（风格稿 toast-color.html 方案 2）。
 * 圆角 16、左侧单线图标加左对齐文字；配色按种类分：info 白卡、success 浅绿底、error 浅红底。
 */
import React, {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {APP_HEADER_CONTENT_HEIGHT} from '@/shell/navigation/AppHeader';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Scheme} from '@/ui/theme/scheme';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {AppToast} from '@/lib/app-toast';
import {ToastContext, type ToastKind, type ToastOptions} from '@/ui/toast/toast-context';

export {useToast} from '@/ui/toast/toast-context';

type ToastState = {
    message: string;
    kind: ToastKind;
    actionLabel?: string;
    onAction?: () => void;
};

type ToastPalette = {
    background: string;
    border: string;
    text: string;
    icon: string;
    /** 操作按钮的文字色。 */
    action: string;
    /** 操作按钮的底色（半透明）。 */
    actionBackground: string;
};

const TOAST_MS = 2500;
const ACTION_TOAST_MS = 8000;

/** 三种卡片的配色；图标随种类换（信息 / 绿勾 / 红叹号），操作按钮与图标同色。 */
const TOAST_ICON: Record<ToastKind, LineIconName> = {info: 'info', success: 'check-circle', error: 'alert-circle'};
const TOAST_PALETTE: Record<ToastKind, (t: ReturnType<typeof Scheme.tokensFor>) => ToastPalette> = {
    info: t => ({background: t.surfaceElevated, border: t.border, text: t.text, icon: t.textSecondary, action: t.primary, actionBackground: t.borderLight}),
    success: t => ({background: t.successContainer, border: Scheme.withAlpha(t.success, 0.35), text: t.onSuccessContainer, icon: t.success, action: t.success, actionBackground: Scheme.withAlpha(t.success, 0.14)}),
    error: t => ({background: t.errorContainer, border: Scheme.withAlpha(t.danger, 0.35), text: t.onErrorContainer, icon: t.danger, action: t.danger, actionBackground: Scheme.withAlpha(t.danger, 0.14)}),
};

export function ToastHost({children}: {children: ReactNode}) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const [toast, setToast] = useState<ToastState | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(
        () => () => {
            if (timerRef.current != null) {
                clearTimeout(timerRef.current);
            }
        },
        [],
    );

    const showToast = useCallback((msg: string, options?: ToastOptions) => {
        if (timerRef.current != null) {
            clearTimeout(timerRef.current);
        }
        setToast({
            message: msg,
            kind: options?.kind ?? 'info',
            actionLabel: options?.actionLabel,
            onAction: options?.onAction,
        });
        const duration = options?.actionLabel ? ACTION_TOAST_MS : TOAST_MS;
        timerRef.current = setTimeout(() => setToast(null), duration);
    }, []);

    // 挂载期间把 showToast 注册给模块级桥，供 service 层使用。
    useEffect(() => {
        AppToast.registerSink((message, kind) => showToast(message, kind == null ? undefined : {kind}));
        return () => {
            AppToast.registerSink(null);
        };
    }, [showToast]);

    const hasAction = Boolean(toast?.actionLabel && toast.onAction);
    const palette = toast == null ? null : TOAST_PALETTE[toast.kind](tokens);

    return (
        <ToastContext.Provider value={{showToast}}>
            {children}
            {toast != null && palette != null ? (
                <View
                    testID="toast-message"
                    pointerEvents={hasAction ? 'box-none' : 'none'}
                    style={[
                        styles.toast,
                        {
                            top: insets.top + APP_HEADER_CONTENT_HEIGHT + 10,
                            backgroundColor: palette.background,
                            borderColor: palette.border,
                        },
                    ]}
                >
                    <LineIcon name={TOAST_ICON[toast.kind]} color={palette.icon} size={20} />
                    <Text style={[styles.text, {color: palette.text}]}>{toast.message}</Text>
                    {hasAction ? (
                        <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                                toast.onAction?.();
                                if (timerRef.current != null) {
                                    clearTimeout(timerRef.current);
                                }
                                setToast(null);
                            }}
                            style={({pressed}) => [
                                styles.action,
                                {backgroundColor: pressed ? Scheme.withAlpha(palette.icon, 0.24) : palette.actionBackground},
                            ]}
                        >
                            <Text style={[styles.actionText, {color: palette.action}]}>{toast.actionLabel}</Text>
                        </Pressable>
                    ) : null}
                </View>
            ) : null}
        </ToastContext.Provider>
    );
}

const styles = StyleSheet.create({
    toast: {
        position: 'absolute',
        left: 16,
        right: 16,
        zIndex: 999,
        // 圆角 16 是 toast 卡片自己的档位（比弹窗的 20 小一级），与列表卡片同值。
        borderRadius: 16,
        borderWidth: 1,
        flexDirection: 'row',
        paddingHorizontal: 16,
        paddingVertical: 13,
        alignItems: 'center',
        gap: 10,
        elevation: 4,
        shadowColor: '#000',
        shadowOpacity: 0.12,
        shadowRadius: 10,
        shadowOffset: {width: 0, height: 3},
    },
    text: {flex: 1, fontSize: 14, lineHeight: 20},
    action: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
    },
    actionText: {
        fontSize: 14,
        fontWeight: '600',
    },
});
