/**
 * Platform SKSP driver registration for the desktop main process.
 * Invariant: call once per process before opening the DB connection.
 */
import { SkspMacRegister } from "@novel-master/sksp-mac";
import { SkspWindowsRegister } from "@novel-master/sksp-windows";
import { SkspLinuxRegister } from "@novel-master/sksp-linux";
import { SkspFactory } from "@novel-master/core/factory";

// nm-style 注记：文件名 register- 动词前缀，按内容主体起名（DesktopSksp，镜像 mobile mobile-sksp.ts 的 MobileSksp）。
export namespace DesktopSksp {
    /** Registers the OS-appropriate SKSP driver and returns its registry name. */
    // nm-style: keep-local — runtime.test 直引断言平台驱动注册（4 个调用点）；内联会破坏测试锁名。
    export function registerDriver() {
        return SkspFactory.registerPlatformDriver({ macos: SkspMacRegister.register, linux: SkspLinuxRegister.register, windows: SkspWindowsRegister.register }, process.platform);
    }
}
