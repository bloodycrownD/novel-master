/**
 * MCP 配置校验：新建 / 改服务器行时的 ID 与地址规则（错误码与 detail 沿用旧保存口）。
 *
 * @module domain/component/mcp/mcp-config.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { McpChanges, McpServer } from "@/api/model/mcp/mcp-server.js";
import { McpServerRules } from "@/api/model/mcp/mcp-server-rules.js";

const HTTP_URL_PATTERN = /^https?:\/\//i;

export const McpConfigValidator = {
    /** ID 规则（表单判定先剥边缘空白由调用方完成，这里与旧 `isValidId` 同口径）。 */
    isValidId: (id: string): boolean => McpServerRules.isValidId(id),

    /** 新建一行前的校验：ID 合法、地址以 http(s):// 开头。 */
    validateServer: (server: McpServer): Result<void, AppError> => {
        if (!McpServerRules.isValidId(server.id)) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "ID 只能使用英文字母、数字和下划线" }));
        }
        if (!HTTP_URL_PATTERN.test(server.url.trim())) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "URL 必须以 http:// 或 https:// 开头" }));
        }
        return Result.ok(undefined);
    },

    /** 改一行前的校验：只校验传了的地址列。 */
    validateChanges: (changes: McpChanges): Result<void, AppError> => {
        if (changes.url !== undefined && !HTTP_URL_PATTERN.test(changes.url.trim())) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "URL 必须以 http:// 或 https:// 开头" }));
        }
        return Result.ok(undefined);
    },
} as const;
