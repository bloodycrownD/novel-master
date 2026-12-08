/**
 * 用户 VFS 保存：锚点 diff → `edit`，失败 fallback `write`；同步生成 action XML。
 *
 * @module domain/component/vfs/user-vfs-save-mapping
 */

import { diffArrays, type ArrayChange } from "diff";
import { Text } from "@/api/common/text.js";
import { UserVfsActionXml } from "./user-vfs-action-xml.js";
import type { ToolUseBlock } from "@/api/model/chat/content-block.js";

/** 保存映射参数对象（>4 参收口）：`replaceAll` 由原 options 展平；原 `saved` 入参（与 `fileContentAtSave` 恒等的死参）已沿调用链删除。 */
export type UserVfsSaveMappingParams = {
    /** 保存前磁盘内容；`null` 表示新文件。 */
    readonly baseline: string | null;
    readonly path: string;
    /** 用户保存后的全文。 */
    readonly fileContentAtSave: string;
    /** edit 工具 input 透传 `options.replaceAll`。 */
    readonly replaceAll?: boolean;
};

/** edit hunk 描述（与 tool_use.input 及 action XML 同源）。 */
interface UserVfsEditHunk {
    readonly index: number;
    readonly oldString: string;
    readonly newString: string;
}

type UserVfsSaveMappingResult =
    | { readonly kind: "noop" }
    | {
            readonly kind: "write";
            readonly path: string;
            readonly content: string;
            readonly reason?: "new-file" | "anchor-not-unique";
        }
    | {
            readonly kind: "edit";
            readonly path: string;
            readonly toolUses: readonly ToolUseBlock[];
            readonly editHunks: readonly UserVfsEditHunk[];
        };

type LineChangeRegion = {
    readonly oldStart: number;
    readonly oldEnd: number;
    readonly newStart: number;
    readonly newEnd: number;
};

/**
 * 行级 diff（Myers，`diff` 包 diffArrays）→ 闭区间变更块：相邻 added/removed
 * （中间没有公共行）归并成一个变更块。
 * 纯插入侧 oldStart > oldEnd、纯删除侧 newStart > newEnd，由对称扩展处理。
 *
 * nm-style: keep-local — 函数体是 5 个块游标（oldIdx/newIdx/blockOldStart/blockNewStart/inBlock）
 * 加 flush 闭包组成的归并状态机，承载「相邻变更归并成闭区间」这一独立不变量；
 * 内联进 mapToToolUses 会把该状态机与锚点扩展循环的逐区间的游标互相缠绕，两个不变量失去边界。
 */
function collectChangeRegions(parts: ReadonlyArray<ArrayChange<unknown>>): LineChangeRegion[] {
    const regions: LineChangeRegion[] = [];
    let oldIdx = 0; // 已消费的 baseline 行号（开区间端点）
    let newIdx = 0; // 已消费的 saved 行号（开区间端点）
    let blockOldStart = 0; // 当前变更块在 baseline 的起点
    let blockNewStart = 0; // 当前变更块在 saved 的起点
    let inBlock = false;
    // 把当前变更块落成一个 region；oldEnd/newEnd 用闭区间（开区间端点 - 1）。
    // nm-style: keep-closure — 模块级纯函数内部的算法进行态游标（5 个块游标变异共享），已在函数私有作用域，参数化 7 参不成立。
    const flush = (oldEndExclusive: number, newEndExclusive: number): void => {
        if (!inBlock) return;
        regions.push({ oldStart: blockOldStart, oldEnd: oldEndExclusive - 1, newStart: blockNewStart, newEnd: newEndExclusive - 1 });
        inBlock = false;
    };
    for (const part of parts) {
        if (part.added) {
            // 进入变更块时记下起点（此时两侧都还没推进，天然对齐到块首）。
            if (!inBlock) {
                inBlock = true;
                blockOldStart = oldIdx;
                blockNewStart = newIdx;
            }
            newIdx += part.count;
        } else if (part.removed) {
            if (!inBlock) {
                inBlock = true;
                blockOldStart = oldIdx;
                blockNewStart = newIdx;
            }
            oldIdx += part.count;
        } else {
            // 公共行会切断变更块：先落盘当前块，再同步推进两侧指针。
            flush(oldIdx, newIdx);
            oldIdx += part.count;
            newIdx += part.count;
        }
    }
    flush(oldIdx, newIdx);
    return regions;
}

export const UserVfsSaveMapping = {
    /**
     * 将用户保存映射为 `edit` 多 hunk 或 `write` fallback / no-op。
     * nm-style: keep-public — 保存→edit/write 的映射规则认识 UserVfsSaveMappingParams/hunk 契约，归 component 域；
     * 唯一生产调用方 build-user-vfs-turn-op.manager 持域对象引用编排，内联进 manager 是分层违规。
     */
    mapToToolUses(p: UserVfsSaveMappingParams): UserVfsSaveMappingResult {
        const { baseline, path, fileContentAtSave } = p;
        const content = fileContentAtSave;
        if (baseline != null && baseline === content) {
            return { kind: "noop" };
        }
        if (baseline == null) {
            return { kind: "write", path, content, reason: "new-file" };
        }

        const baselineLines = Text.splitLines(baseline);
        const savedLines = Text.splitLines(content);
        const regions = collectChangeRegions(diffArrays([...baselineLines], [...savedLines]));
        if (regions.length === 0) {
            return { kind: "noop" };
        }

        const hunks: UserVfsEditHunk[] = [];
        const toolUses: ToolUseBlock[] = [];

        for (const region of regions) {
            // 基于 Myers 输出做对称线性扩展：每轮把上下文向首尾各扩 radius 行，
            // 找到第一个在 baseline 中唯一出现的锚点就返回。
            let anchor: { oldString: string; newString: string } | null = null;
            const maxRadius = Math.max(baselineLines.length, savedLines.length);
            for (let radius = 0; radius <= maxRadius; radius++) {
                const oldStart = Math.max(0, region.oldStart - radius);
                const oldEnd = Math.min(baselineLines.length - 1, region.oldEnd + radius);
                const newStart = Math.max(0, region.newStart - radius);
                const newEnd = Math.min(savedLines.length - 1, region.newEnd + radius);
                if (oldStart > oldEnd || newStart > newEnd) continue;
                const oldString = Text.joinLines(baselineLines.slice(oldStart, oldEnd + 1));
                if (oldString === "") continue;
                let occurrences = 0;
                for (let pos = 0; ; ) {
                    const hit = baseline.indexOf(oldString, pos);
                    if (hit < 0) break;
                    occurrences += 1;
                    pos = hit + oldString.length;
                }
                if (occurrences !== 1) continue;
                anchor = { oldString, newString: Text.joinLines(savedLines.slice(newStart, newEnd + 1)) };
                break;
            }
            if (anchor == null || anchor.oldString === baseline) {
                return {
                    kind: "write",
                    path,
                    content,
                    reason: "anchor-not-unique",
                };
            }
            hunks.push({
                index: hunks.length + 1,
                oldString: anchor.oldString,
                newString: anchor.newString,
            });
            toolUses.push({
                type: "tool_use",
                id: "",
                name: "edit",
                input: {
                    path,
                    oldString: anchor.oldString,
                    newString: anchor.newString,
                    ...(p.replaceAll === true ? { options: { replaceAll: true } } : {}),
                },
            });
        }

        return {
            kind: "edit",
            path,
            toolUses,
            editHunks: hunks,
        };
    },

    /** 生成 write 的 `<action name="write">`（正文在 JSON `content`）。 */
    buildWriteActionXml(path: string, _reason: "new-file" | "anchor-not-unique" = "anchor-not-unique", content = ""): string {
        return UserVfsActionXml.build("write", { path, content });
    },

    /** 生成 edit：每个 hunk 一条 `<action name="edit">`（oldString/newString）。
     * nm-style: keep-public — edit action XML 的字段拼装与换行 join 是本组件的 wire 契约；唯一生产调用方 build-user-vfs-turn-op.manager 只认结果串，不该知道字段形状。 */
    buildEditActionXml(path: string, editHunks: readonly UserVfsEditHunk[]): string {
        const actions = editHunks.map((hunk) => UserVfsActionXml.build("edit", { path, oldString: hunk.oldString, newString: hunk.newString }));
        return actions.join("\n");
    },

    /** 生成 delete / mkdir / rename / move 的 `<action name="…">`。 */
    buildSimpleActionXml(kind: "delete" | "mkdir" | "rename" | "move", attrs: Record<string, string>): string {
        if (kind === "delete") {
            const params: Record<string, unknown> = { path: attrs.path ?? "" };
            if (attrs.recursive === "true") {
                params.recursive = true;
            }
            return UserVfsActionXml.build("delete", params);
        }
        if (kind === "mkdir") {
            return UserVfsActionXml.build("mkdir", { path: attrs.path ?? "" });
        }
        // rename（同目录）与 move（跨目录）JSON 字段同为 from/to；VFS 底层仍 mv。
        return UserVfsActionXml.build(kind, {
            from: attrs.from ?? "",
            to: attrs.to ?? "",
        });
    },
} as const;
