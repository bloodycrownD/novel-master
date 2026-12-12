/**
 * R9 聊天链接点击意图三步编排（mobile chat-link-nav 与 desktop ipcVfsResolveChatLink
 * 的合并单源）。
 *
 * 顺序：① http(s) 外跳判定（ChatLinkResolver.isHttp 单源）；② 目标识别
 * （mailto / 非法序列 / 纯锚点 → none，识别本体 ChatLinkResolver.resolve）；
 * ③ 候选根探测——按入参层级序列（`levels`）推导 workplace 根后逐根 `list(parent)`
 * 单层列举比对 basename，仅 `kind === "file"` 命中（目录目标 no-op；父目录不存在
 * 时 list 走 `Result.err`，一律按不存在处理）。
 *
 * 根推导（照搬起点基线 desktop vfs-path.ts:102-105 / mobile chat-link-nav.ts 的
 * 现行为，逐字对拍）：`session` 层需要 projectId+sessionId（缺则跳过）、`project`
 * 层需要 projectId（缺则跳过）、`global` 层无条件——desktop 现行三层序列
 * 会话→项目→全局、mobile 两层会话→项目，两端差异由入参 `levels` 原样保留。
 *
 * 探测通道是本进程会话树服务，与 runtime 契约 `vfs()` 同引用——经取值属性
 * 取 vfs 行（行体造的函数即桌面现状 sessionVfs），装配期注入随之取消。
 *
 * @module domain/manager/chat/chat-link-route
 */

import { ChatLinkResolver } from "@/internal/domain/component/chat/resolve-chat-link-target.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { Path } from "@/api/common/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { ChatLinkRoute, ChatLinkRouteParams } from "@/api/model/chat/chat-link-route.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";

/** R9 链接路由编排器（探测原语统一为 list 单层列举比对 basename）。 */
export class ChatLinkRouter {
    /** 本进程会话树服务（与 runtime 契约 `vfs()` 同引用；探测只读 list 单层列举）。 */
    private get sessionVfs(): () => VfsService { return CoreInternal.get("vfs"); }

    /**
   * 解析链接点击意图：http 外跳 → 识别 → 候选根探测。
   * 失败通道：编排本身无业务失败（识别不出与探测未命中都是意图数据），恒
   * `Result.ok`；`Result` 通道为服务签名预留。
   */
    // nm-style: keep-local — route 独立承载构造注入的会话树探测通道（sessionVfs）与三步探测管线（http 判定 → 识别 → 逐根 list），内联会把 manager 的域编排散进 api service 面（裁决①：业务编排放 manager）。
    async route(params: ChatLinkRouteParams): Promise<Result<ChatLinkRoute, AppError>> {
        // 两端现行为都在 http 判定前 trim（mobile chat-link-nav.ts:35 / desktop
        // renderer chat-link-route.ts:52），外跳 URL 也带回 trimmed 原文——统一在
        // 入口 trim 一次保持行为不变。
        const trimmed = params.target.trim();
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
        //    按入参层级序列逐根单层列举比对 basename；join 失败 = 目标不可能存在，
        //    按未命中续探。父目录取核心层 Path.dirname（根返回自身）；父目录不存在
        //    时 list 走 `Result.err`，一律按不存在处理。仅 kind === "file" 命中
        //    （目录目标 no-op）。
        const vfs = this.sessionVfs();
        for (const level of params.levels) {
            // 单层级的 workplace 根推导（基线现行为逐字：缺层级前置条件 → null = 跳过该层）。
            let root: string | null;
            if (level === "session") {
                root = params.projectId != null && params.sessionId != null ? VfsRoots.sessionWorkplace(params.projectId, params.sessionId) : null;
            } else if (level === "project") {
                root = params.projectId != null ? VfsRoots.projectWorkplace(params.projectId) : null;
            } else {
                root = VfsRoots.globalWorkplace();
            }
            if (root == null) {
                continue;
            }
            const absolute = Path.join(root, resolvedTarget);
            if (!absolute.ok) {
                continue;
            }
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
    }
}
