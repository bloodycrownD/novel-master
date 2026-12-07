/**
 * 模块级 runtime holder：`src/bootstrap/app-entry.ts` 的 startMobileApp 装配完成时 set，
 * 之后 lib 层（hooks / service / manager）经这里取 runtime——它是 lib 取 runtime 的唯一口。
 * 形态对齐 services.ts（模块级 holder，对象管理）；界面层（screens / components / ui /
 * shell）禁止 import 本文件（mobile-boundary 守卫规则三）。
 */
import {AssertionError} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '../manager/runtime.port';

const NOT_PROVIDED = 'RuntimeHolder 未注入：runtime 由 src/bootstrap/app-entry 的 startMobileApp 在装配就绪时 set，请确认应用已完成启动装配';

const holder: {current: MobileNovelMasterRuntime | null} = {current: null};

export namespace RuntimeHolder {
    // nm-style: keep-public — 写入侧只该有一个调用方（应用启动的装配入口），单点是设计目标
    /** 装配完成（runtime 就绪）时调用；clear 注销（热重载 / 测试清理）。 */
    export function set(next: MobileNovelMasterRuntime): void {
        holder.current = next;
    }

    export function get(): MobileNovelMasterRuntime {
        const current = holder.current;
        if (current == null) {
            // nm-throw: keep — 不变量破坏（装配顺序错了才可达），按总纲走 AssertionError，不占产品码。
            throw new AssertionError(NOT_PROVIDED);
        }
        return current;
    }

    export function clear(): void {
        holder.current = null;
    }
}
