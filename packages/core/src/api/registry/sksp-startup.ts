/**
 * SKSP 平台启动装配（`@novel-master/core/registry` 密钥库启动段）：平台驱动
 * 名称解析、按名注册与环境密钥库实例构造。三个函数不是对象，不进行表，与
 * CoreServices 一起从 `@novel-master/core/registry` 转出（spec「工厂里剩下的
 * 几样东西」；createEnvSecretStore 为桌面装 skspEnv 条目必须调的启动函数，
 * 与另外两个同落点——负责人拍板）。
 * 定义逐字搬自 SkspFactory 的同名方法
 * （internal/domain/manager/sksp/sksp-factory.manager.ts）；原装配出口
 * api/factory/sksp/sksp-factory.ts 随工厂目录退役。
 *
 * @module api/registry/sksp-startup
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { EnvSecretStoreLike } from "@/api/model/sksp/env-secret-store-like.js";
import { SkspPlatform, type PlatformSkspName } from "@/internal/domain/component/sksp/platform.js";
import { EnvSecretStore } from "@/internal/domain/manager/sksp/sksp-factory.manager.js";

/**
 * 解析平台字符串 → SKSP driver 名称（desktop 启动装配用）。platform 由调用方
 * 显式注入：RN 下 `process.platform` 没有 shim（见 apps/mobile/src/polyfills.ts），
 * core 端不做隐式读取。
 */
// 逐字搬自 SkspFactory.resolvePlatformDriverName（sksp-factory.manager.ts:84-93）。
// nm-style: keep-public — SkspPlatform 已收出 driver 出口（平台注册归位本装配面），
// 本方法是 apps 的唯一解析通道；内联会把 SkspPlatform 重新暴露给应用。
// nm-style: keep-bare — 登记表出口契约按函数名转出（spec 拍板两函数从
// @novel-master/core/registry 转出），desktop register-platform-drivers 按名引用。
export function resolvePlatformDriverName(platform: string): Result<PlatformSkspName, AppError> {
    return SkspPlatform.resolveName(platform);
}

/**
 * 解析平台名并按名注册对应 SKSP 驱动（desktop 启动装配入口）。平台注册动作
 * 由各端注入（native 驱动包是 app 依赖，core 不反向依赖）；解析失败沿
 * Result.err 通道原样返回，不触任何注册回调。
 */
// 逐字搬自 SkspFactory.registerPlatformDriver（sksp-factory.manager.ts:95-113）。
// nm-style: keep-public — 唯一调用方（desktop 装配）不能 own 本逻辑：SkspPlatform
// 已收出 driver 出口，解析+注册的编排归 core 装配面（条目拍板），内联即归位回退。
// nm-style: keep-bare — 登记表出口契约按函数名转出（spec 拍板两函数从
// @novel-master/core/registry 转出），desktop register-platform-drivers 按名引用。
export function registerPlatformDriver(drivers: { macos: () => void; linux: () => void; windows: () => void }, platform: string): Result<PlatformSkspName, AppError> {
    const name = SkspPlatform.resolveName(platform);
    if (!name.ok) return name;
    if (name.value === "macos") {
        drivers.macos();
    } else if (name.value === "linux") {
        drivers.linux();
    } else {
        drivers.windows();
    }
    return name;
}

/**
 * 创建 env 只读 store 实例（desktop 启动装配的 skspEnv 条目用；env 只读、
 * get/has，读取优先级 env > DB 由复合密钥库行 `secretStore` 承担）。
 */
// 逐字搬自 SkspFactory.createEnvSecretStore（internal/domain/manager/sksp/sksp-factory.manager.ts）。
// nm-style: keep-bare — 登记表出口契约按函数名转出（负责人拍板：与另外两个启动
// 函数同落点，桌面 create-desktop-runtime 按名引用）；EnvSecretStore 实现本体
// 保持 internal，不进公开面。api/factory 的同名方法随第三波目录删除一并退役。
// nm-style: keep-public — 隔离依赖方向：EnvSecretStore 是 internal 类（明确不进
// 任何 package.json 出口），本函数是 apps 构造 skspEnv 条目值的唯一公开通道；
// 调用点直 new 会把 internal 类暴露给应用。
export function createEnvSecretStore(): EnvSecretStoreLike {
    return new EnvSecretStore();
}
