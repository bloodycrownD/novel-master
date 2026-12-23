/**
 * 会话消息 `raw.metadata` 读取零件（synthetic / 用户 VFS 等）。
 *
 * 类型与 `VFS_SEMANTIC_KINDS` 本体上移公开类型层 `api/model/message/message-metadata`；
 * 本文件只承载 `read` 读取方法（经 ChatPartsService.read 成员暴露）。
 *
 * @module domain/component/message/message-metadata-reader
 */

import type { MessageMetadata as MessageMetadataShape } from "@/api/model/message/message-metadata.js";

export const MessageMetadata = {
    /** 从 `raw` 对象读取 metadata（无则 undefined）。 */
    read(raw: Record<string, unknown> | null | undefined): MessageMetadataShape | undefined {
        if (raw == null) {
            return undefined;
        }
        const meta = raw.metadata;
        if (meta == null || typeof meta !== "object" || Array.isArray(meta)) {
            return undefined;
        }
        return meta as MessageMetadataShape;
    },
} as const;
