/**
 * 存储配置有效性判定类型。
 *
 * 失效原因分类的真源已上移公开类型层（api/model/agent，随 StoredConfigAssessment
 * 服务契约对外），此处转出保持既有内部 import 路径不变。
 *
 * @module domain/component/agent/stored-config-validity/types
 */

import type { StoredConfigInvalidCode } from "@/api/model/agent/stored-config-assessment.js";

export type { StoredConfigInvalidCode };

/** 存储 wire 有效性判定结果。 */
export type StoredConfigHealth<T> =
    | { readonly status: "valid"; readonly value: T }
    | {
            readonly status: "invalid";
            readonly code: StoredConfigInvalidCode;
            /** 技术细节，次要展示 */
            readonly message: string;
            readonly storedSchemaVersion?: number;
        };
