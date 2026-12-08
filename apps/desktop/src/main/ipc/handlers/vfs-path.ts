/**
 * VFS 路径 IPC handlers — 根解析 / 路径原语 / 聊天链接探测（vfs-path-interface §5.4）。
 *
 * 界面进程不引用核心层（preload 既有规定），一切路径计算经本通道由主进程代做；
 * 算法单源在核心层（`Path` / `VfsRoots`），本文件只做分派、参数校验与边界转码，
 * 不写死任何路径片段、不自写反推正则。
 *
 * @module ipc/handlers/vfs-path
 */
import type {
    IpcResult,
    VfsPathRequest,
    VfsPathResponse,
    VfsResolveChatLinkRequest,
    VfsResolveChatLinkResponse,
    VfsResolveRootRequest,
    VfsResolveRootResponse,
} from "../../../../shared/ipc-types.js";
import { Path } from "@novel-master/core/common";
import { AppError } from "@novel-master/core/common";
import { VfsRoots } from "@novel-master/core/model/vfs";
import { LogFactory } from "@novel-master/core/common";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";

const log = LogFactory.create("desktop.ipc.vfs-path");

export const VfsPathIpc = {
    /**
   * 按业务编号取根绝对路径：scope 分派到 `VfsRoots` 对应取根函数；
   * 参数不全（projectWorkplace 缺 projectId 等）报参数错误。
   */
    async resolveRoot(req: VfsResolveRootRequest): Promise<IpcResult<VfsResolveRootResponse>> {
        try {
            if (req.scope === "projectWorkplace") {
                if (req.projectId == null) return IpcResults.err(FormatIpcError.format(VfsPathIpc.invalidArgument("scope projectWorkplace 需要 projectId")));
                return IpcResults.ok({ rootPath: VfsRoots.projectWorkplace(req.projectId) });
            }
            if (req.scope === "sessionWorkplace") {
                if (req.projectId == null || req.sessionId == null) return IpcResults.err(FormatIpcError.format(VfsPathIpc.invalidArgument("scope sessionWorkplace 需要 projectId 与 sessionId")));
                return IpcResults.ok({ rootPath: VfsRoots.sessionWorkplace(req.projectId, req.sessionId) });
            }
            if (req.scope === "globalWorkplace") {
                return IpcResults.ok({ rootPath: VfsRoots.globalWorkplace() });
            }
            if (req.scope === "skills") {
                if (req.skillDomain == null) return IpcResults.err(FormatIpcError.format(VfsPathIpc.invalidArgument("scope skills 需要 skillDomain")));
                if (req.skillDomain === "project" && req.projectId == null) return IpcResults.err(FormatIpcError.format(VfsPathIpc.invalidArgument("skillDomain project 需要 projectId")));
                return IpcResults.ok({ rootPath: VfsRoots.skillRoot(req.skillDomain, req.projectId) });
            }
            return IpcResults.err(FormatIpcError.format(VfsPathIpc.invalidArgument(`未知 scope: ${String(req.scope)}`)));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 路径原语分派：join / relative / basename / dirname / displayRelative / hasPrefix。 */
    async pathOp(req: VfsPathRequest): Promise<IpcResult<VfsPathResponse>> {
        try {
            switch (req.op) {
                case "join": {
                    const joined = Path.join(req.base, ...req.segments);
                    if (!joined.ok) return IpcResults.err(FormatIpcError.format(joined.error));
                    return IpcResults.ok({ path: joined.value });
                }
                case "relative": {
                    const relative = Path.relative(req.relativeTo, req.path);
                    if (!relative.ok) return IpcResults.err(FormatIpcError.format(relative.error));
                    return IpcResults.ok({ path: relative.value });
                }
                case "basename":
                    return IpcResults.ok({ path: Path.basename(req.path) });
                case "dirname": {
                    const dir = Path.dirname(req.path);
                    if (!dir.ok) return IpcResults.err(FormatIpcError.format(dir.error));
                    return IpcResults.ok({ path: dir.value });
                }
                case "displayRelative":
                    // 不属于任何业务根（含非法路径）→ null，界面退回显示文件名。
                    return IpcResults.ok({ path: VfsRoots.relativeToOwningRoot(req.path) });
                case "hasPrefix":
                    return IpcResults.ok({ path: null, ok: Path.hasPrefix(req.path, req.prefix) });
                default:
                    return IpcResults.err(FormatIpcError.format(VfsPathIpc.invalidArgument(`未知 op: ${String((req as { op?: unknown }).op)}`)));
            }
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 聊天链接目标探测：意图识别（http 外跳 / 识别不出静默）留在界面，这里只做
   * 候选根探测——按会话工作区 → 项目工作区 → 全局工作区的顺序 `Path.join` 后
   * 逐根 `vfs.read`（目录算未命中），返回首个命中的绝对路径；都不命中返回 null。
   */
    async resolveChatLink(req: VfsResolveChatLinkRequest): Promise<IpcResult<VfsResolveChatLinkResponse>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const roots: string[] = [];
            if (req.projectId != null && req.sessionId != null) roots.push(VfsRoots.sessionWorkplace(req.projectId, req.sessionId));
            if (req.projectId != null) roots.push(VfsRoots.projectWorkplace(req.projectId));
            roots.push(VfsRoots.globalWorkplace());
            for (const root of roots) {
                const absolute = Path.join(root, req.target);
                // target 已由界面 ChatLinkResolver 规范化；join 失败 = 目标不可能存在，按未命中续探。
                if (!absolute.ok) {
                    log.info("chat link probe join miss", { root, target: req.target, detail: absolute.error.message });
                    continue;
                }
                const probe = await built.value.vfs().read(absolute.value);
                if (probe.ok) {
                    return IpcResults.ok({ path: absolute.value });
                }
                log.info("chat link probe miss", { path: absolute.value, code: probe.error.code });
            }
            return { ok: true, data: null };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** IPC 入参形态错误的参数错误（错误码表内通用「调用方参数不对」）。 */
    invalidArgument(detail: string): AppError {
        return new AppError("CLI_INVALID_ARGUMENT", { detail });
    },
} as const;
