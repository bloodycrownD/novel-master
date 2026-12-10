/**
 * Desktop renderer 的 VFS 翻译边界（x1 守卫的 TRANSLATION_BOUNDARY 文件）：
 * core 侧 descriptor 工厂经 `VfsParts` 服务成员（§一表 26/27，零件收回 internal 后
 * 的对外出口）拿 descriptor，本层经 `coreT` 翻译成 string 再导出，renderer
 * 消费点零改动。禁止 `export *`；统一路径模型（vfs-unified-path-rework）下面板与
 * 请求全部直接使用树内绝对路径，VfsScope 等五域类型已随 core 退役。
 */

import { VfsParts } from "@novel-master/core/service/vfs";
import { coreT } from "./core-i18n.js";

export function formatVfsErrorForUser(error: unknown): string {
    return coreT(VfsParts.formatErrorForUser(error));
}

export function validateVfsEntryName(name: string): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    const result = VfsParts.validateEntryName(name);
    return result.ok ? result : { ok: false, reason: coreT(result.reason) };
}
