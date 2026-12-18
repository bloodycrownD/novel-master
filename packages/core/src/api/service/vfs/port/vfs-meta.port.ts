/**
 * 文件树元信息服务端口：改一个条目的规则。
 *
 * @module api/service/vfs/port/vfs-meta.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";

export interface VfsMetaService {
    /** 改一个条目的规则，整份覆盖；条目不存在、规则的种类和条目对不上时报错。 */
    update(path: string, rule: VfsEntryRule): Promise<Result<void, AppError>>;
}
