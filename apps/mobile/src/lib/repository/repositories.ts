/**
 * 运行时仓储注册表：应用启动时由装配方 `provide` 一份全量仓储，之后各层 `get` 取用。
 * 没有装配方时（单测、启动完成前）回退到一份无状态仓储——project / session 一访问即 assert，
 * 它们必须由 runtime 构造。模块级 holder，对象管理。
 */
import {AssertionError} from '@novel-master/core/common';
import type {RepositorySet} from './port/repositories.port';
import {RepositoryFactory} from './repository-factory';

const NOT_PROVIDED = 'Repositories 未注入：project / session 仓储需要 runtime，请在应用启动时 Repositories.provide(RepositoryFactory.create(...))';

/** 未注入时的回退：只有无状态仓储可用；带状态的两个一访问即不变量破坏。 */
const STATELESS: RepositorySet = {
    ...RepositoryFactory.stateless(),
    get project(): RepositorySet['project'] {
        // nm-throw: keep — 本项目总纲约定：不变量破坏（装配顺序错了才可达）走 AssertionError，不占产品错误码；依赖方是启动装配方（app-entry 的 Repositories.provide 时序）
        throw new AssertionError(NOT_PROVIDED);
    },
    get session(): RepositorySet['session'] {
        // nm-throw: keep — 同 project（不变量破坏走 AssertionError 的总纲约定）：装配顺序错了才可达，依赖方同上
        throw new AssertionError(NOT_PROVIDED);
    },
};

const holder: {current: RepositorySet | null} = {current: null};

export const Repositories = {
    // nm-style: keep-public — 注册表的写入侧只该有一个调用方（应用启动的装配方），单点是设计目标
    /** 应用启动（runtime 就绪）时调用；传 null 注销（热重载 / 测试清理）。 */
    provide(next: RepositorySet | null): void {
        holder.current = next;
    },

    get(): RepositorySet {
        return holder.current ?? STATELESS;
    },
} as const;
