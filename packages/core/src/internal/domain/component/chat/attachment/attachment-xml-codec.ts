/**
 * 附件 action XML codec：文件引用 / 目录树 / 批注的编码。
 *
 * 领域编解码器；不依赖 UI，不直接落库。
 *
 * @module domain/component/chat/attachment/attachment-xml-codec
 */

import {UserVfsActionXmlCodec} from "@/internal/domain/component/vfs/user-vfs-action-xml.codec.js";
import type {AnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";

type AttachmentDisplayKind = "full" | "filename" | "header";

/** 附件 XML 编解码器。 */
export const AttachmentXmlCodec = {

    /** `userAttach`：全文 / filename / header（行号正文）。 */
    encodeFileRef(params: {readonly path: string; readonly content: string; readonly display: AttachmentDisplayKind}): string {
        return UserVfsActionXmlCodec.build("userAttach", params);
    },

    /** 目录树：`kind: "dirTree"`，content = ASCII 树（无外层 `<dir>`）。 */
    encodeDirTree(path: string, treeBody: string): string {
        return UserVfsActionXmlCodec.build("userAttach", {path, content: treeBody, kind: "dirTree"});
    },

    /** 批注：划词原文、说明与渲染区间；带行号时多给一个「第 N 行」的位置提示。 */
    encodeAnnotate(draft: AnnotateDraft): string {
        const params: Record<string, unknown> = {path: draft.path, originalText: draft.originalText, userAnnotation: draft.userAnnotation};
        for (const key of ["renderStart", "renderEnd", "startLine", "endLine"] as const) {
            if (draft[key] != null) {
                params[key] = draft[key];
            }
        }
        const {startLine, endLine} = draft;
        if (startLine != null) {
            const start = Math.floor(startLine);
            const end = endLine != null ? Math.max(start, Math.floor(endLine)) : start;
            params.locationLabel = start === end ? `第 ${start} 行` : `第 ${start}-${end} 行`;
        }
        return UserVfsActionXmlCodec.build("annotate", params);
    },
} as const;
