/**
 * 模块级确认弹窗桥：供非组件层（hooks、service 等）弹应用样式的确认框，
 * 并 await 用户的选择（返回哪颗按钮被按了）。ConfirmHost 挂载时注册实现，
 * 未挂载时立即按「无选择」收场（resolve null），调用方不会悬挂。
 * 本文件必须保持零 react-native 依赖（同 app-toast.ts 的理由：lib 各层都可能
 * import，不能被拖进 RN 内部模块）。
 */

export type AppConfirmButton = {
    label: string;
    /** 确认位的危险色标记（删除 / 覆盖这类破坏性动作）。 */
    danger?: boolean;
};

export type AppConfirmRequest = {
    title: string;
    message?: string;
    /** 取消侧按钮；省略 = 单按钮纯告知弹窗（只渲正确认钮）。 */
    cancel?: AppConfirmButton;
    /** 三按钮的中间位（如「稍后」「先拉取」），渲染在取消与确认之间。 */
    middle?: AppConfirmButton;
    /** 确认位按钮（实心主按钮，danger 时危险色）。 */
    confirm: AppConfirmButton;
};

/**
 * 用户的选择。'confirm' / 'middle' / 'cancel' = 对应按钮被按；
 * 'cancel' 还承接遮罩 / 返回键关闭（与 Android 系统 Alert 点外部触发 cancel 钮同口径）；
 * null = 没有任何用户选择（宿主未挂载、弹窗中途被卸载、或被后到的调用覆盖）。
 */
export type AppConfirmChoice = 'confirm' | 'middle' | 'cancel' | null;

type AppConfirmSink = (request: AppConfirmRequest, complete: (choice: AppConfirmChoice) => void) => void;

/** 确认框实现槽（同 app-toast 的形态）：sink 为 null 表示 ConfirmHost 未挂载。 */
const confirmSlot = {
    sink: null as AppConfirmSink | null,
    pending: null as ((choice: AppConfirmChoice) => void) | null,
};

/** 结算在途的确认：清槽并回填选择（没有在途就什么都不做）。 */
function settle(choice: AppConfirmChoice): void {
    const complete = confirmSlot.pending;
    confirmSlot.pending = null;
    complete?.(choice);
}

export namespace AppConfirm {
    export function registerSink(next: AppConfirmSink | null): void {
        confirmSlot.sink = next;
        // 宿主卸载时挂着的弹窗随之消失：等不到用户选择，按「无选择」收场。
        if (next == null) {
            settle(null);
        }
    }

    /**
     * 弹确认框并等用户选择。并发语义：同一时刻只展示一个弹窗，后到的覆盖
     * 先到的（先到的按 null 收场）——不排队，避免过期确认框在上下文已移动后
     * 又冒出来；调用方对 null 一律按「用户没确认」处理，安全。
     */
    export function confirm(request: AppConfirmRequest): Promise<AppConfirmChoice> {
        return new Promise(resolve => {
            if (confirmSlot.sink == null) {
                resolve(null);
                return;
            }
            settle(null);
            confirmSlot.pending = choice => {
                confirmSlot.pending = null;
                resolve(choice);
            };
            confirmSlot.sink(request, confirmSlot.pending);
        });
    }
}
