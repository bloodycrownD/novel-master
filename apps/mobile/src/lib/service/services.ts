/**
 * 运行时服务注册表：应用启动时由装配方 `provide` 一份全量服务，之后各层 `get` 取用。
 * 没有装配方时（单测、启动完成前）直接不变量破坏——每个域服务都依赖 runtime，
 * 没有可回退的无状态成员。模块级 holder，对象管理。
 */
import {AssertionError} from '@novel-master/core/common';
import type {ServiceSet} from './service-set.port';

const NOT_PROVIDED = 'Services 未注入：域服务需要 runtime，请在应用启动时 Services.provide(ServiceFactory.create(...))';

const holder: {current: ServiceSet | null} = {current: null};

export namespace Services {
    // nm-style: keep-public — 注册表的写入侧只该有一个调用方（应用启动的装配方），单点是设计目标
    /** 应用启动（runtime 就绪）时调用；传 null 注销（热重载 / 测试清理）。 */
    export function provide(next: ServiceSet | null): void {
        holder.current = next;
    }

    export function get(): ServiceSet {
        const current = holder.current;
        if (current == null) {
            // nm-throw: keep — 不变量破坏（装配顺序错了才可达），按总纲走 AssertionError，不占产品码。
            throw new AssertionError(NOT_PROVIDED);
        }
        return current;
    }
}
