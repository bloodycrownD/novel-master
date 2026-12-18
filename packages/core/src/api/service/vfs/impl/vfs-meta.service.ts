/**
 * 文件树元信息服务：把元信息管理器的更新原样交给应用层，自己不做编排、不持有状态。
 *
 * @module api/service/vfs/impl/vfs-meta.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { VfsMetaService } from "../port/vfs-meta.port.js";

export class DefaultVfsMetaService implements VfsMetaService {
    private get vfsMetaManager() {
        return CoreContainer.get("vfsMetaManager");
    }

    update(path: string, rule: VfsEntryRule): Promise<Result<void, AppError>> {
        return this.vfsMetaManager.update(path, { rule });
    }
}
