/**
 * 模块级 runtime holder：`src/bootstrap/app-entry.ts` 的 startMobileApp 装配完成时 set，
 * 之后 lib 层（hooks / service / manager）经这里取 runtime——它是 lib 取 runtime 的唯一口。
 * 形态对齐 services.ts（模块级 holder，对象管理）；界面层（screens / components / ui /
 * shell）禁止 import 本文件（mobile-boundary 守卫规则三）。
 */
import {AssertionError} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '../manager/runtime.port';

/** runtime 契约类型的 lib 层转发口：hooks 层禁直引 lib/manager（规则六），经此取类型。 */
export type {MobileNovelMasterRuntime};

const NOT_PROVIDED = 'RuntimeHolder 未注入：runtime 由 src/bootstrap/app-entry 的 startMobileApp 在装配就绪时 set，请确认应用已完成启动装配';

const holder: {current: MobileNovelMasterRuntime | null} = {current: null};

export const RuntimeHolder = {
    // nm-style: keep-public — 写入侧只该有一个调用方（应用启动的装配入口），单点是设计目标
    /** 装配完成（runtime 就绪）时调用；clear 注销（热重载 / 测试清理）。 */
    set(next: MobileNovelMasterRuntime): void {
        holder.current = next;
    },

    get(): MobileNovelMasterRuntime {
        const current = holder.current;
        if (current == null) {
            // nm-throw: keep — 本项目内部约定，非平台强制：set 只由 src/bootstrap/app-entry 的
            // startMobileApp 调用，lib 层（hooks / service / manager）统一经 get 取 runtime；
            // 未 set 先 get 是装配顺序被破坏的编程错误，走 AssertionError 不占产品码，
            // 依赖方（lib 全部 get 调用点）无需也不会 catch 它。
            throw new AssertionError(NOT_PROVIDED);
        }
        return current;
    },

    clear(): void {
        holder.current = null;
    },
} as const;
