import type {TranscriptRow} from '../../service/chat/ChatTranscriptBridge';
import {TranscriptRichHtml} from '@/lib/logic/rich-content/prepare-transcript-rich-html';
import {ScopeKeyCache} from '@/lib/service/chat/scope-key-cache';

// 有界 LRU：空串编码「已算过但无 html」，命中时按 miss 返回 undefined。
const richHtmlCache = ScopeKeyCache.create<string>({maxEntries: 500});

export namespace EnrichTranscriptRows {
    function richHtmlCached(cacheKey: string, content: string): string | undefined {
        const hit = richHtmlCache.get(cacheKey);
        if (hit !== undefined) {
            return hit || undefined;
        }
        const html = TranscriptRichHtml.prepare(content);
        richHtmlCache.set(cacheKey, html ?? '');
        return html;
    }

    /** Adds textHtml/thinkingHtml for assistant rows when richText is enabled. */
    export function enrich(rows: readonly TranscriptRow[], richText: boolean): readonly TranscriptRow[] {
        if (!richText) {
            return rows;
        }
        return rows.map(row => {
            if (row.kind !== 'message' || row.role !== 'assistant') {
                return row;
            }
            return {
                ...row,
                textHtml: row.text ? richHtmlCached(`${row.id}:text:${row.text}`, row.text) : undefined,
                thinkingHtml: row.thinking ? richHtmlCached(`${row.id}:thinking:${row.thinking}`, row.thinking) : undefined,
            };
        });
    }

    /** Test-only: reset the bounded cache between cases. */
    export function clearRichHtmlCacheForTests(): void {
        richHtmlCache.clearAll();
    }
}
