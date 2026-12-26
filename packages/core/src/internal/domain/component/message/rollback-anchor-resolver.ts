/**
 * Turn-boundary rollback anchor: assistant with settled tools → paired tool_result row.
 *
 * @module domain/component/message/rollback-anchor-resolver
 */

import type { StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { ToolUseBlock } from "@/api/model/message/content-block.js";

export const RollbackAnchor = {
    /**
   * Maps the user-clicked message to the effective truncate/checkpoint anchor.
   * Assistant tool turns with paired results anchor at tool_result (turn end).
   */
    resolve(messages: readonly StoredNovelMasterChatMessage[], anchorMessageId: string): StoredNovelMasterChatMessage | undefined {
        const anchor = messages.find((m) => m.id === anchorMessageId);
        if (anchor == null) {
            return undefined;
        }
        if (anchor.role === "assistant") {
            const required = new Set((anchor.content ?? []).filter((b): b is ToolUseBlock => b.type === "tool_use").map((b) => b.id));
            if (required.size === 0) {
                return anchor;
            }
            // First user message after assistant whose tool_result ids cover all tool_use ids.
            for (const message of messages) {
                if (message.seq <= anchor.seq || message.role !== "user") {
                    continue;
                }
                const resultIds = new Set<string>();
                for (const block of message.content ?? []) {
                    if (block.type === "tool_result") {
                        resultIds.add(block.toolUseId);
                    }
                }
                if ([...required].every((id) => resultIds.has(id))) {
                    return message;
                }
            }
        }
        return anchor;
    },
} as const;
