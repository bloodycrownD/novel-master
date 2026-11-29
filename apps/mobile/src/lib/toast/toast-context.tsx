/**
 * toast 的 context 与 hook：全 app 共用的提示通道，宿主是 ui 外层的 ToastHost。
 */
import {createContext, useContext} from 'react';

export type ToastOptions = {
    actionLabel?: string;
    onAction?: () => void;
};

export type ToastContextValue = {
    showToast: (message: string, options?: ToastOptions) => void;
};

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
    const ctx = useContext(ToastContext);
    if (ctx == null) {
        // nm-throw: keep — UI 错误边界语义：hook 契约护栏，渲染期抛给错误边界
        throw new Error('useToast must be used within ToastHost');
    }
    return ctx;
}
