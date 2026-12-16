/**
 * Desktop renderer 的 VFS 翻译边界（x1 守卫的 TRANSLATION_BOUNDARY 文件）：
 * core 侧 descriptor 经登记表 `vfsParts` 行实例的服务成员（§一表 26/27，零件收回
 * internal 后的对外出口）拿取，本层经 `coreT` 翻译成 string 再导出，renderer
 * 消费点零改动。禁止 `export *`；统一路径模型（vfs-unified-path-rework）下面板与
 * 请求全部直接使用树内绝对路径，VfsScope 等五域类型已随 core 退役。
 */

import { CoreServices } from "@novel-master/core/registry";
import { coreT } from "./core-i18n.js";

// 对象装配：原出口模块级单例 VfsParts 删除（不许模块级导出实例），改经登记表
// vfsParts 行取（常驻行，条目名校验 / 错误文案是纯零件，不触碰任何条目）。
const VfsParts = CoreServices.get("vfsService");

export function formatVfsErrorForUser(error: unknown): string {
    return coreT(VfsParts.formatErrorForUser(error));
}

export function validateVfsEntryName(name: string): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    const result = VfsParts.validateEntryName(name);
    return result.ok ? result : { ok: false, reason: coreT(result.reason) };
}
