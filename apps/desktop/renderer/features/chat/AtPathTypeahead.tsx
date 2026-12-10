/**
 * 手输 `@` typeahead：最多 5 条；点选插入完整 `@path`。
 * token 格式化收进核心 ChatPartsService，经 formatToken 端点异步预取
 * （格式化失败的候选不渲染，与旧同步口径一致）。
 */
import { useEffect, useState } from "react";
import { coreT } from "@shared/logic/core-i18n";
import { ipcMessagesFormatToken } from "@/ipc/client";
import type { AtPathRef } from "./composer-at-path";

type AtPathTypeaheadProps = {
    open: boolean;
    candidates: readonly AtPathRef[];
    onSelect: (token: string) => void;
};

export function AtPathTypeahead({
    open,
    candidates,
    onSelect,
}: AtPathTypeaheadProps) {
    const [tokens, setTokens] = useState<ReadonlyMap<string, string>>(new Map());

    useEffect(() => {
        let cancelled = false;
        void Promise.all(candidates.map(async (ref): Promise<readonly [string, string | null]> => {
            const result = await ipcMessagesFormatToken({ path: ref.path, isDir: ref.kind === "dir" });
            return [`${ref.kind}:${ref.path}`, result.ok ? result.data : null];
        })).then((entries) => {
            if (!cancelled) {
                setTokens(new Map(entries.filter((entry): entry is readonly [string, string] => entry[1] != null)));
            }
        });
        return () => {
            cancelled = true;
        };
    }, [candidates]);

    if (!open || candidates.length === 0) {
        return null;
    }
    return (
        <ul
            className="chat-composer__typeahead"
            role="listbox"
            aria-label={coreT({key: "ui.chat.file_path_suggest_aria"})}
        >
            {candidates.map((ref) => {
                const token = tokens.get(`${ref.kind}:${ref.path}`);
                if (token == null) {
                    return null;
                }
                const label = ref.kind === "dir" ? `📁${ref.path}/` : `📄${ref.path}`;
                return (
                    <li key={`${ref.kind}:${ref.path}`} role="option">
                        <button
                            type="button"
                            className="chat-composer__typeahead-item"
                            onMouseDown={(e) => {
                                // 避免抢 textarea blur 导致点选失败
                                e.preventDefault();
                                onSelect(token);
                            }}
                        >
                            {label}
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}
