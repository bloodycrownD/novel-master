/**
 * `vfs-unified-path-v1` 的步骤级失败注入钩子（T-MIG3：迁移中途抛错 → bootstrap
 * 事务回滚 → 夹具与迁移前逐字节一致 → 重新执行成功）。
 *
 * 钩子走 AsyncLocalStorage：上下文随调用链自动传播，**没有模块顶层的可变变量**——
 * 模块顶层只有一个不可变的 storage 实例，可变状态只存在于 `runWithMigrationFailureHook`
 * 划出的异步上下文里，测试之间互不渗漏；生产路径（bootstrap 链路）无上下文、
 * 通知为 no-op，零开销。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/migration-test-hooks
 */

import { AsyncLocalStorage } from "node:async_hooks";

/** 步骤级钩子：迁移体每步开头调用，step 形如 "9"（注入点即步骤 9 打包抽回）。 */
export type MigrationStepHook = (step: string) => void;

const storage = new AsyncLocalStorage<MigrationStepHook>();

export const MigrationTestHooks = {
    /** 测试专用：在 hook 的异步上下文里跑 `fn`（bootstrap 全链路在该链上执行）。 */
    runWith<T>(hook: MigrationStepHook, fn: () => Promise<T>): Promise<T> {
        return storage.run(hook, fn);
    },

    /** 迁移体每步开头调用；无上下文（生产）时 no-op。 */
    notify(step: string): void {
        storage.getStore()?.(step);
    },
} as const;
