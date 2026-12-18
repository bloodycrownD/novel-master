/**
 * 错误域守卫组合（自 `api/common/errors/guards.ts` 收回内部，service-rules §三
 * 准入测试：公共层不许认识业务域）。两个守卫都是 {@link ErrorGuards.inDomain}
 * 的域段一行组合（错误通道迁移三期「guards 统一」的原收口形态原样迁入）；
 * inDomain/domainOf 机制本身仍在 api/common/errors（错误面留任件，两端错误文案
 * 映射的判定入口），本文件只承载带业务域名的组合。
 *
 * @module component/common/error-domain-guards
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";

/** 域守卫签名：收窄到 AppError，不收窄 key。 */
type AppErrorGuard = (e: unknown) => e is AppError;

/**
 * 结构守卫：AppError 且 `code` 落在 VFS 域段（102000-103999），沿 cause 链回溯。
 *
 * VFS 域策略入口（ErrorGuards.inDomain 的 VFS 段位组合），tool 域工具输出格式化
 * 与 message-checkpoint 回滚流共用；内联会把段位策略散到各调用点。
 */
export const isVfsError: AppErrorGuard = (e) => ErrorGuards.inDomain(e, "VFS", "VFS_CHARACTER_CARD");

/**
 * 结构守卫：AppError 且 `code` 落在 SESSION_FS 域段（116000-116999），沿 cause 链回溯。
 *
 * SESSION_FS 域策略入口（{@link ErrorGuards.inDomain} 的 SESSION_FS 段组合），与
 * {@link isVfsError} 同构的域守卫家族成员：rollback-flow.manager 生产调用 + 回滚
 * 系列测试直引。
 */
// nm-style: keep-public — 域守卫家族成员（同 isVfsError）：SESSION_FS 段位策略独占承载，内联会把段组合散进 rollback-flow 调用点与回滚系列测试；生产单点 + 测试 10 处直引不构成内联理由。
export const isSessionFsError: AppErrorGuard = (e) => ErrorGuards.inDomain(e, "SESSION_FS");
