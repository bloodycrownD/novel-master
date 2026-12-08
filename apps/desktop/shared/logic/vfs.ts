/**
 * Desktop renderer 对 `@novel-master/core/model/vfs`、`@novel-master/core/service/vfs` 与 `@novel-master/core/factory` 的具名薄再导出。
 * 禁止 `export *`；统一路径模型（vfs-unified-path-rework）下面板与请求全部
 * 直接使用树内绝对路径，VfsScope 等五域类型已随 core 退役。
 *
 * core 侧 `VfsParts.errorForUser` 返回 descriptor、`VfsParts.validateEntryName` 的
 * reason 为 descriptor（G1.5/G1.6）：本层经 `coreT` 翻译成 string 再导出，renderer
 * 消费点零改动。
 */

import { VfsParts } from "@novel-master/core/service/vfs";
import { coreT } from "./core-i18n.js";

export function formatVfsErrorForUser(error: unknown): string {
    return coreT(VfsParts.errorForUser(error));
}

export function validateVfsEntryName(name: string): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    const result = VfsParts.validateEntryName(name);
    return result.ok ? result : { ok: false, reason: coreT(result.reason) };
}
