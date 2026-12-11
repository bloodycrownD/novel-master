/**
 * Platform SKSP driver registration for the desktop main process.
 * Invariant: call once per process before opening the DB connection.
 */
import { SkspMacRegister } from "@novel-master/sksp-mac";
import { SkspWindowsRegister } from "@novel-master/sksp-windows";
import { SkspLinuxRegister } from "@novel-master/sksp-linux";
import { registerPlatformDriver } from "@novel-master/core/registry";
import { type AppError, Result } from "@novel-master/core/common";

// nm-style 注记：文件名 register- 动词前缀，按内容主体起名（DesktopSksp，镜像 mobile mobile-sksp.ts 的 MobileSksp）。
export const DesktopSksp = {
    /** Registers the OS-appropriate SKSP driver and returns its registry name. */
    // nm-style: keep-local — runtime.test 直引断言平台驱动注册（4 个调用点）；内联会破坏测试锁名。
    // 返回类型显式注解（TS2883）：推断类型经 @novel-master/core/registry 出口的
    // registerPlatformDriver 引到 core internal 的 PlatformSkspName，desktop 声明
    // emit 无法具名——内联同构三值 union（core 侧加值会在此不兼容报红，不会静默
    // 漂移），类型内容与本体逐字一致。
    registerDriver: (): Result<"windows" | "macos" | "linux", AppError> => {
        return registerPlatformDriver({ macos: SkspMacRegister.register, linux: SkspLinuxRegister.register, windows: SkspWindowsRegister.register }, process.platform);
    },
} as const;
