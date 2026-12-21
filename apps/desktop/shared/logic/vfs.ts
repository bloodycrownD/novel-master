/**
 * Desktop renderer 的 VFS 翻译边界（x1 守卫的 TRANSLATION_BOUNDARY 文件）：
 * 条目名校验结果经登记表 `vfsService` 行（文件树服务）的成员取到，本层经 `ErrorMessage.userOf` +
 * `coreT` 把失败原因翻译成 string 再导出。
 * 文件树错误的文案由主进程在 IPC 边界翻译（format-ipc-error），renderer 直接显示 message。禁止 `export *`；统一路径模型（vfs-unified-path-rework）下面板与
 * 请求全部直接使用树内绝对路径，VfsScope 等五域类型已随 core 退役。
 */

import { ErrorMessage, Result } from "@novel-master/core/common";
import { CoreServices } from "@novel-master/core/registry";
import { coreT } from "./core-i18n.js";

// 登记表 vfs 行（文件树服务，无状态，不触碰任何条目）。
const VfsService = CoreServices.get("vfsService");

export function validateVfsEntryName(name: string): Result<void, string> {
    const result = VfsService.validateEntryName(name);
    return result.ok ? Result.ok(undefined) : Result.err(coreT(ErrorMessage.userOf(result.error) ?? result.error.message));
}
