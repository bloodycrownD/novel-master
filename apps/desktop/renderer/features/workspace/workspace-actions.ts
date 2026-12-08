import { DEFAULT_WORKPLACE_DIR_RULE } from "@shared/logic/workplace";
import {
    formatVfsErrorForUser,
    validateVfsEntryName,
} from "@shared/logic/vfs";
import type {
    VfsBatchApplyReportDto,
    WorkplaceSetDirRuleRequest,
} from "@shared/ipc-types";
import {
    ipcVfsBatchIngestFromPaths,
    ipcVfsDelete,
    ipcVfsFileExport,
    ipcVfsFilePick,
    ipcVfsMkdir,
    ipcVfsPath,
    ipcVfsRename,
    ipcVfsWrite,
    ipcVfsZipExport,
    ipcWorkplaceGetDirRule,
    ipcWorkplaceSetDirRule,
    ipcWorkplaceSetFileRule,
} from "@/ipc/client";
import { coreT } from "@shared/logic/core-i18n";
import { entryName } from "./vfs-tree-utils";
import type { WorkspaceContextTarget } from "./workspace-context";
import {
    exportFilePathForTarget,
    parentPathForTarget,
    zipDirectoryPathForTarget,
} from "./workspace-context";

type VfsActionResult = { ok: true } | { ok: false; message: string };

/**
 * VFS 动作失败时把 IPC payload（{code,message}）转成终端用户可见的中文文案；
 * main 侧只透传 VfsError 原文（英文），直接弹给用户看不懂。
 * 文案映射（含 ALREADY_EXISTS「名称不能重复」）统一由 core
 * formatVfsErrorForUser 的 code 文案表提供。
 */
function vfsActionErrorMessage(error: {
    readonly code: string;
    readonly message: string;
}): string {
    return formatVfsErrorForUser(error);
}

// nm-style: keep-public — workspace 面板动作语义族成员（file rule 写入动作）：动作编排（target 校验 + IPC + 失败文案）与 UI 组件分离，单点生产调用是「每个动作一个 UI 触点」的结构使然。
export async function saveFileInclusion( target: WorkspaceContextTarget, inclusionMode: "auto" | "show" | "hide" ): Promise<VfsActionResult> {
    if (target.kind !== "row" || target.row.kind !== "file" || target.rootPath == null) {
        return { ok: false, message: coreT({key: "ui.vfs.invalid_action"}) };
    }
    const result = await ipcWorkplaceSetFileRule({
        rootPath: target.rootPath,
        path: target.row.path,
        inclusionMode,
    });
    return result.ok ? { ok: true } : { ok: false, message: result.error.message };
}

/**
 * createWorkspaceEntry 的参数对象（>4 参签名收口）：目标位置与新建入参同对象，
 * 字段名即文档。
 */
export type CreateWorkspaceEntryParams = {
    readonly target: WorkspaceContextTarget;
    readonly kind: "file" | "folder";
    readonly name: string;
};

export async function createWorkspaceEntry(p: CreateWorkspaceEntryParams): Promise<VfsActionResult> {
    const { target, kind, name } = p;
    // 与 core 服务层同规则的前置校验（控制字符/纯空白/首尾空格/./..），
    // 不合法时直接返回中文 reason，不发 IPC；main 进程侧仍会兕底拦。
    const nameCheck = validateVfsEntryName(name);
    if (!nameCheck.ok) {
        return { ok: false, message: nameCheck.reason };
    }
    // 新路径经 IPC join 算（路径计算一律 main 代做，vfs-path-interface §5.4）。
    const joined = await ipcVfsPath({ op: "join", base: parentPathForTarget(target), segments: [name.trim()] });
    if (!joined.ok || joined.data.path == null) {
        return { ok: false, message: joined.ok ? coreT({key: "ui.vfs.invalid_action"}) : joined.error.message };
    }
    const path = joined.data.path;
    if (kind === "file") {
        const result = await ipcVfsWrite({ path, content: "" });
        return result.ok
            ? { ok: true }
            : { ok: false, message: vfsActionErrorMessage(result.error) };
    }
    const mkdirResult = await ipcVfsMkdir({ path });
    if (!mkdirResult.ok) {
        return { ok: false, message: vfsActionErrorMessage(mkdirResult.error) };
    }
    // 规则写入是 workplace 动作而非 VFS 动作，失败文案保持原文透出
    const ruleResult = await ipcWorkplaceSetDirRule(defaultDirRuleRequest(path, target));
    return ruleResult.ok
        ? { ok: true }
        : { ok: false, message: ruleResult.error.message };
}

/** renameWorkspaceEntry 的结果：成功侧带算好的新绝对路径（App 复用同步预览 tab，不重算）。 */
export type RenameWorkspaceEntryResult = { ok: true; newPath: string } | { ok: false; message: string };

// nm-style: keep-public — workspace 面板动作语义族成员（rename 动作）：名称校验 + 新路径拼装 + IPC 编排与 UI 分离，单点触点是结构使然；测试直引对拍编排。
export async function renameWorkspaceEntry( target: WorkspaceContextTarget, newName: string ): Promise<RenameWorkspaceEntryResult> {
    if (target.kind !== "row") {
        return { ok: false, message: coreT({key: "ui.vfs.invalid_action"}) };
    }
    const nameCheck = validateVfsEntryName(newName);
    if (!nameCheck.ok) {
        return { ok: false, message: nameCheck.reason };
    }
    const row = target.row;
    // 新路径 = 行数据的父目录（DTO 带出，不再自己截取）经 IPC join 新名字
    // （vfs-path-interface §5.4）。
    const joined = await ipcVfsPath({ op: "join", base: row.parentPath, segments: [newName.trim()] });
    if (!joined.ok || joined.data.path == null) {
        return { ok: false, message: joined.ok ? coreT({key: "ui.vfs.invalid_action"}) : joined.error.message };
    }
    const newPath = joined.data.path;
    const result = await ipcVfsRename({ oldPath: row.path, newPath });
    return result.ok
        ? { ok: true, newPath }
        : { ok: false, message: vfsActionErrorMessage(result.error) };
}

// nm-style: keep-public — workspace 面板动作语义族成员（delete 动作）：递归删除编排与 UI 分离，单点触点是结构使然。
export async function deleteWorkspaceEntry( target: WorkspaceContextTarget ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (target.kind !== "row") {
        return { ok: false, message: coreT({key: "ui.vfs.invalid_action"}) };
    }
    const result = await ipcVfsDelete({
        path: target.row.path,
        recursive: true,
    });
    return result.ok
        ? { ok: true }
        : { ok: false, message: vfsActionErrorMessage(result.error) };
}

/** 规则请求的公共字段（rootPath + 目录键 + core 默认规则值）。 */
function dirRuleBase(dirPath: string, target: WorkspaceContextTarget, ruleEnabled: boolean): WorkplaceSetDirRuleRequest {
    return {
        rootPath: target.rootPath ?? "/",
        dirPath,
        sortField: DEFAULT_WORKPLACE_DIR_RULE.sortField,
        sortOrder: DEFAULT_WORKPLACE_DIR_RULE.sortOrder,
        headCount: DEFAULT_WORKPLACE_DIR_RULE.headCount,
        tailCount: DEFAULT_WORKPLACE_DIR_RULE.tailCount,
        fillPolicy: DEFAULT_WORKPLACE_DIR_RULE.fillPolicy,
        ruleEnabled,
    };
}

/** 新建目录时持久化的默认规则（规则启用）。 */
// nm-style: keep-public — 规则请求语义族成员（与 emptyDirRuleForm 共享 dirRuleBase，仅 ruleEnabled 位不同）：「新建落盘的规则」与「弹窗初值」是同一契约的两个配置面。
export function defaultDirRuleRequest( dirPath: string, target: WorkspaceContextTarget ): WorkplaceSetDirRuleRequest {
    return dirRuleBase(dirPath, target, true);
}

/**
 * 无持久化规则记录时弹窗展示的表单初值（规则关闭，其余字段同 Core 默认）。
 */
// nm-style: keep-public — 规则请求语义族成员（与 defaultDirRuleRequest 成对的初值面），测试直引对拍初值契约。
export function emptyDirRuleForm( dirPath: string, target: WorkspaceContextTarget ): WorkplaceSetDirRuleRequest {
    return dirRuleBase(dirPath, target, false);
}

// nm-style: keep-public — workspace 面板动作语义族成员（规则表单装载动作）：读规则失败/无记录回落 emptyDirRuleForm 的编排与 UI 分离，单点触点是结构使然。
export async function loadDirRuleForm( target: WorkspaceContextTarget ): Promise<WorkplaceSetDirRuleRequest | null> {
    if (target.kind !== "row" || target.row.kind !== "dir" || target.rootPath == null) {
        return null;
    }
    const result = await ipcWorkplaceGetDirRule({
        rootPath: target.rootPath,
        dirPath: target.row.path,
    });
    if (result.ok && result.data) {
        return {
            rootPath: target.rootPath,
            dirPath: target.row.path,
            ruleEnabled: result.data.ruleEnabled,
            sortField: result.data.sortField,
            sortOrder: result.data.sortOrder,
            headCount: result.data.headCount,
            tailCount: result.data.tailCount,
            fillPolicy: result.data.fillPolicy,
        };
    }
    return emptyDirRuleForm(target.row.path, target);
}

export async function saveDirRule( input: WorkplaceSetDirRuleRequest ): Promise<{ ok: true } | { ok: false; message: string }> {
    const result = await ipcWorkplaceSetDirRule(input);
    return result.ok ? { ok: true } : { ok: false, message: result.error.message };
}

export function entryLabelForTarget(target: WorkspaceContextTarget): string {
    if (target.kind === "blank") {
        return coreT({key: "ui.vfs.entry_label"});
    }
    const row = target.row;
    // 文件行读 DTO 的 `name`，目录行读展示名（未填充回退路径末段）——不再自己截取。
    if (row.kind === "file") {
        return row.name;
    }
    return row.label ?? entryName(row.path);
}

/**
 * 单文件导入的「已应用」结果。
 *
 * 在 spec 钉死的 `{status:'applied'; report}` 之外**多带一个** `skippedBinary`：
 * D6 要求非 UTF-8 被跳过的数量必须明示给用户，而跳过信息只在这一层能看到
 * （main 侧把非 UTF-8 判掉后不会写库，回不上 VFS）。多带字段对只读
 * `status`/`report` 的消费方无影响，Step 3 的 App 接线直接拿它出 toast。
 */
type SingleFileImportApplied = {
    readonly status: "applied";
    readonly report: VfsBatchApplyReportDto;
    readonly skippedBinary: readonly string[];
};

type SingleFileImportOutcome =
    | { readonly status: "cancelled" }
    | {
            readonly status: "needs-confirm";
            readonly hostPaths: string[];
            readonly conflictCount: number;
        }
    | SingleFileImportApplied;

/**
 * 单文件导入首段：弹框选文件 → 走既有批量 ingest 通道（**未**确认覆盖）。
 *
 * 刻意复用 `VFS_BATCH_INGEST_FROM_PATHS` 而非新开一条端到端通道：覆盖确认必须能
 * 在**不重弹文件选择框**的前提下再提交一次，这是两段式协议的全部价值（needs_confirm
 * DTO / apply report / skippedBinary toast / pushWorkspaceMutated 全部零改动复用）。
 *
 * IPC 失败一律抛出（错误文案由 main 侧给出）：本模块是纯编排，toast 归 App 接线，
 * 不在这里做 UI。
 */
// nm-style: keep-public — 单文件导入两段式协议的首段（选文件 → 未确认 ingest，needs_confirm 协议编排队），与 confirmSingleFileImport 成对；App 接线单点触点 + 测试直引对拍协议编排。
export async function startSingleFileImport( targetDir: string ): Promise<SingleFileImportOutcome> {
    const picked = await ipcVfsFilePick();
    if (!picked.ok) {
        // nm-throw: keep — 本项目约定：本模块是纯编排层，IpcResult 解包失败一律 throw（线格式无 Result 通道，错误文案由 main 侧给出），toast 归 App 接线；依赖它的是 App 侧对 startSingleFileImport 的 try/catch
        throw new Error(picked.error.message || coreT({key: "ui.vfs.pick_file_failed"}));
    }
    const hostPath = picked.data;
    if (hostPath == null) {
        return { status: "cancelled" };
    }

    const result = await ipcVfsBatchIngestFromPaths({
        targetDir,
        hostPaths: [hostPath],
        overwriteConfirmed: false,
    });
    if (!result.ok) {
        // nm-throw: keep — 本项目约定：编排层 IpcResult 解包失败一律 throw（线格式无 Result 通道），依赖它的是 App 侧对 startSingleFileImport 的 try/catch
        throw new Error(result.error.message || coreT({key: "ui.common.import_failed"}));
    }
    if (result.data.status === "needs_confirm") {
        return {
            status: "needs-confirm",
            hostPaths: [hostPath],
            conflictCount: result.data.conflicts.length,
        };
    }
    return {
        status: "applied",
        report: result.data.report,
        skippedBinary: result.data.skippedBinary,
    };
}

/** 单文件导入次段：同一通道二次提交（`overwriteConfirmed: true`）。 */
// nm-style: keep-public — 单文件导入两段式协议的次段（确认覆盖二次提交），与 startSingleFileImport 成对；App 接线单点触点 + 测试直引对拍协议编排。
export async function confirmSingleFileImport( targetDir: string, hostPaths: string[] ): Promise<SingleFileImportApplied> {
    const result = await ipcVfsBatchIngestFromPaths({
        targetDir,
        hostPaths,
        overwriteConfirmed: true,
    });
    if (!result.ok) {
        // nm-throw: keep — 本项目约定：编排层 IpcResult 解包失败一律 throw（线格式无 Result 通道），依赖它的是 App 侧对 confirmSingleFileImport 的 try/catch
        throw new Error(result.error.message || coreT({key: "ui.common.import_failed"}));
    }
    if (result.data.status !== "applied") {
        // 已确认覆盖后 core 仍报 needs_confirm 属协议破损；宁可显式失败也不静默当成功。
        // nm-throw: keep — 本项目约定：两段式协议不变量破坏（带 overwriteConfirmed 仍回 needs_confirm）按编程错误处理，显式抛出而非静默当成功；依赖它的是 App 侧对 confirmSingleFileImport 的 try/catch
        throw new Error(coreT({key: "ui.vfs.import_incomplete"}));
    }
    return {
        status: "applied",
        report: result.data.report,
        skippedBinary: result.data.skippedBinary,
    };
}

/**
 * 菜单侧「导出」分派：文件行走单文件另存（无确认，类型直达），目录 / 空白行走既有
 * ZIP 导出（子树语义）。
 *
 * 分流直接复用 `exportFilePathForTarget`（非 null 即文件行）——两个 helper 互为镜像
 * 各管一半（`zipDirectoryPathForTarget` 管 ZIP 侧），不再在本函数里重写一遍
 * row/file 判定，否则两处各写一遍迟早漂移。ZIP 侧的目录取法仍复用
 * `zipDirectoryPathForTarget`（blank → 所在面板根、dir → 其 path），该 helper 对
 * 文件行返回 null 而文件行已在上面分流，故 `?? "/"` 只是防御。
 */
// nm-style: keep-public — workspace 面板动作语义族成员（导出分派动作）：文件行/目录行的双通道导出编排与 UI 分离，单点触点是结构使然；测试直引对拍分派。
export async function exportWorkspaceTarget( target: WorkspaceContextTarget ): Promise<"saved" | "cancelled"> {
    const logicalPath = exportFilePathForTarget(target);
    if (logicalPath != null) {
        const single = await ipcVfsFileExport({
            logicalPath,
        });
        if (!single.ok) {
            // nm-throw: keep — 本项目约定：编排层 IpcResult 解包失败一律 throw（线格式无 Result 通道），依赖它的是 App 侧对 exportWorkspaceTarget 的 try/catch
            throw new Error(single.error.message || coreT({key: "ui.common.export_failed"}));
        }
        return single.data;
    }

    const directoryPath = zipDirectoryPathForTarget(target) ?? "/";
    const zip = await ipcVfsZipExport({ directoryPath });
    if (!zip.ok) {
        // nm-throw: keep — 本项目约定：编排层 IpcResult 解包失败一律 throw（线格式无 Result 通道），依赖它的是 App 侧对 exportWorkspaceTarget 的 try/catch
        throw new Error(zip.error.message || coreT({key: "ui.common.export_failed"}));
    }
    return zip.data;
}
