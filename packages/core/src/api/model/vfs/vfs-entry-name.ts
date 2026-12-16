/**
 * @module api/model/vfs/vfs-entry-name
 */

import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";

/** 条目名校验的结果：通过，或不通过并带一条给用户看的原因。 */
export type VfsEntryNameValidation = { readonly ok: true } | { readonly ok: false; readonly reason: CoreMessageDescriptor };
