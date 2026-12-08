/**
 * desktop-runtime-singleton 的测试替身（模型开关 IPC 测试用）：runtime 从
 * globalThis.__modelToggleTestRuntime 取，由测试文件在用例前设置。
 *
 * 与 run-abort-runtime-stub.mjs 同契约：真实 `getDesktopRuntime()` 返回
 * `Result<DesktopNovelMasterRuntime, AppError>`，替身必须同形回 `Result.ok(rt)`。
 */
import { Result } from "@novel-master/core/common";

export const DesktopRuntimeSingleton = {
  async get() {
    const rt = globalThis.__modelToggleTestRuntime;
    if (rt == null) {
      throw new Error("测试未设置 globalThis.__modelToggleTestRuntime");
    }
    return Result.ok(rt);
  },
};
