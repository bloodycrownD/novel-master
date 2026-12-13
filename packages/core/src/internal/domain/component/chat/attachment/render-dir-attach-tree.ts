/**
 * `@` 目录附件：仅列出根下直子名字（文件 / 文件夹），`$filetree` 风格 ASCII，
 * 不读正文、不写 file_cache、无加载状态后缀。
 *
 * 2026-12-14 拆层：本组件只留纯计算——输入是调用方（attachment-hydrator
 * 管理器）已经取到的目录条目，输出是树正文字符串；取数（list）的异步步骤
 * 由管理器先行 await，目录不存在（list Err）按空清单传入，仍输出根行。
 *
 * @module domain/component/chat/attachment/render-dir-attach-tree
 */

import {Encoding} from "@/api/common/encoding.js";
import type {VfsListEntry} from "@/api/model/vfs/vfs-list-entry.js";

/** 单次目录树拼装 UTF-8 上限（SPEC：512KiB）。 */
const ATTACH_DIR_TREE_MAX_UTF8_BYTES = 512 * 1024;

/** {@link DirAttachTreeRenderer.render} 入参（目录根、已取到的直子条目、可选截断阈值）。 */
interface RenderDirAttachTreeParams {
    readonly rootDir: string;
    readonly entries: readonly VfsListEntry[];
    /** 覆盖截断阈值（单测用）；默认 {@link ATTACH_DIR_TREE_MAX_UTF8_BYTES}。 */
    readonly maxUtf8Bytes?: number;
}

type ChildEntry = { readonly kind: "dir" | "file"; readonly name: string };

/** 取 path 末段名；目录带尾 `/`。 */
function entryDisplayName(entryPath: string, kind: "file" | "directory"): string {
    const parts = entryPath.replace(/\/+$/, "").split("/").filter(Boolean);
    const base = parts[parts.length - 1] ?? entryPath;
    return kind === "directory" ? `${base}/` : base;
}

/**
 * 目录树渲染纯件：`normalizeRoot` 供管理器取数（list）与渲染共用同一归一根；
 * `render` 渲染以 `rootDir` 为根的 depth=1 `$filetree` ASCII 树正文（**无**外层
 * `<dir>`），超长截断并在树末追加 `[truncated]` 注释行。
 *
 * 例：
 * ```
 * notes/
 * ├── sub/
 * └── a.md
 * ```
 * nm-style: keep-local — 目录树格式化独立纯函数，prepare 单点调用但含截断/排序/根标签逻辑。
 */
export const DirAttachTreeRenderer = {

    /** 归一化目录根（去尾斜杠，空串回根 `/`）；list 取数与 render 共用同一归一结果。 */
    normalizeRoot(rootDir: string): string {
        return rootDir.replace(/\/+$/, "") || "/";
    },

    /** nm-style: keep-public — prepare 目录附件单点渲染入口；测试直接锁 ASCII 树。 */
    render(p: RenderDirAttachTreeParams): string {
        const maxBytes = p.maxUtf8Bytes ?? ATTACH_DIR_TREE_MAX_UTF8_BYTES;
        const normalizedRoot = DirAttachTreeRenderer.normalizeRoot(p.rootDir);
        let rootLine = "/";
        if (normalizedRoot !== "/") {
            const idx = normalizedRoot.lastIndexOf("/");
            const base = idx >= 0 ? normalizedRoot.slice(idx + 1) : normalizedRoot;
            rootLine = base.length > 0 ? `${base}/` : "/";
        }

        const entries = p.entries;

        const dirs: ChildEntry[] = [];
        const files: ChildEntry[] = [];
        for (const e of entries) {
            if (e.kind === "directory") {
                dirs.push({kind: "dir", name: entryDisplayName(e.path, "directory")});
            } else {
                files.push({kind: "file", name: entryDisplayName(e.path, "file")});
            }
        }
        dirs.sort((a, b) => a.name.localeCompare(b.name));
        files.sort((a, b) => a.name.localeCompare(b.name));
        const children = [...dirs, ...files];

        // 根行 + 直子（├── / └──）；单层无需 │ 深层前缀；截断预算仅计树正文（不含外壳）
        const parts: string[] = [`${rootLine}\n`];
        let truncated = false;

        for (let i = 0; i < children.length; i++) {
            const isLast = i === children.length - 1;
            const branch = isLast ? "└── " : "├── ";
            const chunk = `${branch}${children[i]!.name}\n`;
            const next = parts.join("") + chunk;
            if (Encoding.utf8ByteLength(next) > maxBytes) {
                truncated = true;
                break;
            }
            parts.push(chunk);
        }

        let treeBody = parts.join("").replace(/\n$/, "");
        if (truncated) {
            treeBody = `${treeBody}\n<!-- [truncated] -->`;
        }
        return treeBody;
    },
} as const;
