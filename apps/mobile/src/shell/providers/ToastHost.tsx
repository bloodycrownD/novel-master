/**
 * 全 app 共用的提示卡片：浮在顶部标题栏下方（风格稿 toast-color.html 方案 2）。
 * 圆角 16、左侧单线图标加左对齐文字；配色按种类分：info 白卡、success 浅绿底、error 浅红底。
 * 样式（含 kind 色面）住 styles/shell/providers/ToastHost.styles；LineIcon 的 color
 * 是 props（非样式），经 useUnistyles 取主题值。
 */
import React, {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {Pressable, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useUnistyles} from 'react-native-unistyles';
import {APP_HEADER_CONTENT_HEIGHT} from '@/components/chrome/AppHeader';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {AppToast} from '@/lib/app-toast';
import {toastStyles} from '@/styles/shell/providers/ToastHost.styles';
import {ToastContext, type ToastKind, type ToastOptions} from '@/ui/toast/toast-context';

type ToastState = {
    message: string;
    kind: ToastKind;
    actionLabel?: string;
    onAction?: () => void;
};

const TOAST_MS = 2500;
const ACTION_TOAST_MS = 8000;

/** 三种卡片的图标；操作按钮与图标同色。 */
const TOAST_ICON: Record<ToastKind, LineIconName> = {info: 'info', success: 'check-circle', error: 'alert-circle'};

export function ToastHost({children}: {children: ReactNode}) {
    const {theme} = useUnistyles();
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
    const kind = toast?.kind ?? 'info';
    const iconColor = {info: theme.textSecondary, success: theme.success, error: theme.danger}[kind];
    const variantStyles = toastStyles.useVariants({kind});

    return (
        <ToastContext.Provider value={{showToast}}>
            {children}
            {toast != null ? (
                <View
                    testID="toast-message"
                    pointerEvents={hasAction ? 'box-none' : 'none'}
                    style={[variantStyles.toast, {top: insets.top + APP_HEADER_CONTENT_HEIGHT + 10}]}
                >
                    <LineIcon name={TOAST_ICON[toast.kind]} color={iconColor} size={20} />
                    <Text style={variantStyles.text}>{toast.message}</Text>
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
                            style={({pressed}) => toastStyles.action(pressed, toast.kind)}
                        >
                            <Text style={variantStyles.actionText}>{toast.actionLabel}</Text>
                        </Pressable>
                    ) : null}
                </View>
            ) : null}
        </ToastContext.Provider>
    );
}
