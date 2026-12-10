/**
 * R9 聊天链接点击意图三步编排（mobile chat-link-nav 与 desktop ipcVfsResolveChatLink
 * 的合并单源）。
 *
 * 顺序：① http(s) 外跳判定（ChatLinkResolver.isHttp 单源）；② 目标识别
 * （mailto / 非法序列 / 纯锚点 → none，识别本体 ChatLinkResolver.resolve）；
 * ③ 候选根探测——按调用方传入的根序列 `Path.join` 后逐根 `list(parent)` 单层
 * 列举比对 basename，仅 `kind === "file"` 命中（目录目标 no-op；父目录不存在
 * 时 list 走 `Result.err`，一律按不存在处理）。
 *
 * 候选根序列由调用方按现行为传（desktop 会话→项目→全局三根；mobile 会话→
 * 项目两根）——两端差异由参数承载，行为不变。
 *
 * @module domain/manager/chat/chat-link-route
 */

import { ChatLinkResolver } from "@/internal/domain/component/chat/resolve-chat-link-target.js";
import { Path } from "@/api/common/path.js";
import type { ChatLinkRoute, ChatLinkTarget } from "@/api/model/chat/chat-link-route.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";

/** 链接探测通道：核心 VFS 的单层列举读法。 */
export type ChatLinkRouteVfsProbe = Pick<VfsService, "list">;

/** R9 链接路由编排器（探测原语统一为 list 单层列举比对 basename）。 */
export const ChatLinkRouter = {
    /**
   * 解析链接点击意图：http 外跳 → 识别 → 候选根探测。
   * 失败通道：编排本身无业务失败（识别不出与探测未命中都是意图数据），恒
   * `Result.ok`；`Result` 通道为服务签名预留。
   */
    async route(target: ChatLinkTarget, roots: readonly string[], vfs: ChatLinkRouteVfsProbe): Promise<Result<ChatLinkRoute, AppError>> {
        // 两端现行为都在 http 判定前 trim（mobile chat-link-nav.ts:35 / desktop
        // renderer chat-link-route.ts:52），外跳 URL 也带回 trimmed 原文——统一在
        // 入口 trim 一次保持行为不变。
        const trimmed = target.trim();
        // ① http(s) 直接外跳（URL 原文带回，外跳执行留宿主）
        if (ChatLinkResolver.isHttp(trimmed)) {
            return Result.ok({ kind: "external", url: trimmed });
        }
        // ② mailto 及其它 scheme、非法序列、纯锚点等均为 null → 维持现状无动作
        const resolvedTarget = ChatLinkResolver.resolve(trimmed);
        if (resolvedTarget == null) {
            return Result.ok({ kind: "none" });
        }
        // ③ 相对目标拼上候选根（核心层 Path.join，不写 `${root}${target}` 模板），
        //    逐根单层列举比对 basename；join 失败 = 目标不可能存在，按未命中续探。
        for (const root of roots) {
            const absolute = Path.join(root, resolvedTarget);
            if (!absolute.ok) {
                continue;
            }
            // 父目录取核心层 Path.dirname（根返回自身）；父目录不存在时 list 走
            // `Result.err`，一律按不存在处理。仅 kind === "file" 命中（目录目标 no-op）。
            const parentDir = Path.dirname(absolute.value);
            if (!parentDir.ok) {
                continue;
            }
            const listed = await vfs.list(parentDir.value);
            if (!listed.ok) {
                continue;
            }
            if (listed.value.some((entry) => entry.path === absolute.value && entry.kind === "file")) {
                return Result.ok({ kind: "preview", path: absolute.value });
            }
        }
        return Result.ok({ kind: "not-found", path: resolvedTarget });
    },
} as const;
