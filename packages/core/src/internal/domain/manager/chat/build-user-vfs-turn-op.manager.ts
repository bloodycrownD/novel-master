/**
 * 从 UI VFS 操作构建 {@link UserVfsTurnOp} 入参。
 *
 * @module domain/manager/chat/build-user-vfs-turn-op
 */

import { attachmentPath } from "@/internal/domain/component/chat/message/attachment-path-calculator.js";
import { UserVfsSaveMappingCalculator } from "@/internal/domain/component/vfs/user-vfs-save-mapping-calculator.js";
import { UserVfsActionXml } from "@/internal/domain/component/vfs/user-vfs-action-xml-codec.js";
import type { UserVfsTurnOp, UserVfsTurnToolSpec } from "@/internal/domain/model/chat/user-vfs-turn-op.js";

/** 工具 ID 自增序号（模块内 holder，对象管理）。 */
const toolIdCounter = { seq: 0 };

/** 保存编辑 op 参数（>4 参收口）：保存前的磁盘内容由用户保存通道读过交进来，`null` 表示新文件。 */
export type UserVfsSaveOpParams = {
    readonly baseline: string | null;
    readonly path: string;
    /** 用户保存后的全文。 */
    readonly fileContentAtSave: string;
    /** edit 工具 input 透传 `options.replaceAll`。 */
    readonly replaceAll?: boolean;
};

/** UI VFS turn op 构建器集合（delete / mkdir / rename / moveBatch / create / save；原 UserVfsTurnOps 对象字面量补成类，登记内部行 userVfsTurnOps）。 */
export class UserVfsTurnOps {
    allocToolIds(count: number, prefix: string): string[] {
        const stamp = Date.now();
        return Array.from({ length: count }, (_, index) => `tu_${prefix}_${stamp}_${toolIdCounter.seq++}_${index}`);
    }

    toOp(actionXml: string, tools: UserVfsTurnToolSpec[]): UserVfsTurnOp {
        return { actionXml, tools };
    }

    /** 构建删除操作 op。 */
    // nm-style: keep-public — 会话 VFS turn op 构造器：UserVfsTurnManager 经登记行 userVfsTurnOps 调用、测试逐操作断言；方法名即操作类型。
    buildDelete(path: string, recursive = true): UserVfsTurnOp {
        const actionXml = UserVfsSaveMappingCalculator.buildSimpleActionXml("delete", {
            path,
            ...(recursive ? { recursive: "true" } : {}),
        });
        const [id] = this.allocToolIds(1, "delete");
        return this.toOp(actionXml, [{ id, name: "fs", input: { action: "rm", path, recursive } }]);
    }

    /** 构建新建目录操作 op。 */
    // nm-style: keep-public — 会话 VFS turn op 构造器：UserVfsTurnManager 经登记行 userVfsTurnOps 调用、测试逐操作断言；方法名即操作类型。
    buildMkdir(path: string): UserVfsTurnOp {
        const actionXml = UserVfsSaveMappingCalculator.buildSimpleActionXml("mkdir", { path });
        const [id] = this.allocToolIds(1, "mkdir");
        return this.toOp(actionXml, [{ id, name: "fs", input: { action: "mkdir", path } }]);
    }

    /**
   * 构建重命名/移动操作 op。
   * 同目录 → `<action name="rename">`；跨目录 → `name="move"`；VFS 仍 `mv`。
   */
    // nm-style: keep-public — 会话 VFS turn op 构造器：UserVfsTurnManager 经登记行 userVfsTurnOps 调用、测试逐操作断言；方法名即操作类型。
    buildRename(from: string, to: string): UserVfsTurnOp {
        const kind = attachmentPath.actionBetween(from, to);
        const actionXml = UserVfsSaveMappingCalculator.buildSimpleActionXml(kind, { from, to });
        const [id] = this.allocToolIds(1, kind);
        return this.toOp(actionXml, [{ id, name: "fs", input: { action: "mv", from, to } }]);
    }

    /**
     * 构建批量移动操作 op：一轮操作、一个 fs 工具调用（批量 mv），目标目录已存在同名条目或源不存在的跳过。
     */
    buildMoveBatch(paths: readonly string[], targetDir: string): UserVfsTurnOp {
        const actionXml = UserVfsActionXml.build("move", { paths, to: targetDir });
        const [id] = this.allocToolIds(1, "move");
        return this.toOp(actionXml, [{ id, name: "fs", input: { action: "mv", paths, to: targetDir } }]);
    }

    /** 构建新建文件（write）操作 op。 */
    // nm-style: keep-public — 会话 VFS turn op 构造器：UserVfsTurnManager 经登记行 userVfsTurnOps 调用、测试逐操作断言；方法名即操作类型。
    buildCreateFile(path: string, content = ""): UserVfsTurnOp {
        const actionXml = UserVfsSaveMappingCalculator.buildWriteActionXml(path, "new-file", content);
        const [id] = this.allocToolIds(1, "create");
        return this.toOp(actionXml, [{ id, name: "write", input: { path, content } }]);
    }

    /**
   * 构建保存编辑操作 op；内容无变化时返回 `null`（no-op）。
   */
    // nm-style: keep-public — 会话 VFS turn op 构造器：UserVfsTurnManager 经登记行 userVfsTurnOps 调用、测试逐操作断言；方法名即操作类型。
    buildSave(p: UserVfsSaveOpParams): UserVfsTurnOp | null {
        const mapped = UserVfsSaveMappingCalculator.mapToToolUses(p);

        if (mapped.kind === "noop") {
            return null;
        }

        if (mapped.kind === "write") {
            const actionXml = UserVfsSaveMappingCalculator.buildWriteActionXml(mapped.path, mapped.reason ?? "anchor-not-unique", mapped.content);
            const [id] = this.allocToolIds(1, "write");
            const writeInput: Record<string, unknown> = {
                path: mapped.path,
                content: mapped.content,
            };
            return this.toOp(actionXml, [{ id, name: "write", input: writeInput }]);
        }

        const actionXml = UserVfsSaveMappingCalculator.buildEditActionXml(mapped.path, mapped.editHunks);
        const ids = this.allocToolIds(mapped.toolUses.length, "edit");
        const tools = mapped.toolUses.map((toolUse, index) => ({
            id: ids[index]!,
            name: toolUse.name,
            input: toolUse.input,
        }));
        return this.toOp(actionXml, tools);
    }
}
