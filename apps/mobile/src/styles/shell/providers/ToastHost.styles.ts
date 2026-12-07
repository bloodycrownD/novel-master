/**
 * Toast 卡片样式：布局定值 + kind × 三套色面（variants）。success / error 的边框、
 * 操作按钮底色按旧 palette 口径用 Scheme.withAlpha 从主题 token 现算——样式表随主题
 * 重算（ThemeProvider 喂值），alpha 值跟着一起刷新。
 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';
import type {ToastKind} from '@/ui/toast/toast-context';

export const toastStyles = StyleSheet.create(theme => {
    // 操作按钮压下时以「卡片图标色」加深，松开用各类的按钮底色（与旧 TOAST_PALETTE 同值）。
    const actionColor: Record<ToastKind, string> = {info: theme.textSecondary, success: theme.success, error: theme.danger};
    const actionBackground: Record<ToastKind, string> = {info: theme.borderLight, success: Scheme.withAlpha(theme.success, 0.14), error: Scheme.withAlpha(theme.danger, 0.14)};
    return {
        toast: {
            position: 'absolute',
            left: 16,
            right: 16,
            zIndex: 999,
            // 圆角 16 是 toast 卡片自己的档位（比弹窗的 20 小一级），主题里没有对应 token。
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
            variants: {
                kind: {
                    info: {backgroundColor: theme.surfaceElevated, borderColor: theme.border},
                    success: {backgroundColor: theme.successContainer, borderColor: Scheme.withAlpha(theme.success, 0.35)},
                    error: {backgroundColor: theme.errorContainer, borderColor: Scheme.withAlpha(theme.danger, 0.35)},
                },
            },
        },
        text: {
            flex: 1,
            fontSize: 14,
            lineHeight: 20,
            variants: {
                kind: {
                    info: {color: theme.text},
                    success: {color: theme.onSuccessContainer},
                    error: {color: theme.onErrorContainer},
                },
            },
        },
        // pressed 是 Pressable 渲染函数的运行时状态、kind 随卡片种类，都作动态实参。
        // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
        action: (pressed: boolean, kind: ToastKind) => ({paddingHorizontal: 10, paddingVertical: 4, borderRadius: theme.radiusFull, backgroundColor: pressed ? Scheme.withAlpha(actionColor[kind], 0.24) : actionBackground[kind]}),
        actionText: {
            fontSize: 14,
            fontWeight: '600',
            variants: {
                kind: {
                    info: {color: theme.primary},
                    success: {color: theme.success},
                    error: {color: theme.danger},
                },
            },
        },
    };
});
