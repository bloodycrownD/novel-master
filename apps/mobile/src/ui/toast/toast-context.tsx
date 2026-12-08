/**
 * toast 的 context 与 hook：全 app 共用的提示通道，宿主是 ui 外层的 ToastHost。
 */
import {createContext, useContext} from 'react';

/**
 * 提示的种类，决定卡片配色（风格稿 toast-color.html 方案 2）：
 * info 白卡（没有成败之分的通知）；success 浅绿底；error 浅红底。
 * 判定口径看这条提示在告诉用户什么，而不是它从哪段代码发出：catch 分支里「操作没成」是 error，
 * 「没找到 / 不支持 / 已取消」这类中性结果仍是 info。
 */
export type ToastKind = 'info' | 'success' | 'error';

export type ToastOptions = {
    kind?: ToastKind;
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
        // nm-throw: keep — 本项目约定：hook 契约护栏，Provider 外调用属编程错误——渲染期 throw 中止本次渲染暴露装配错误（应用未挂 Error Boundary，dev 红屏兜底）
        throw new Error('useToast must be used within ToastHost');
    }
    return ctx;
}
