/**
 * WebView transcript scroll snapshots (schema v2, forward DOM semantics).
 * v1 inverted FlatList snapshots are discarded on read.
 */

/** Transcript → host 滚动快照 schema（v2，前向 DOM 语义）。 */
export const CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION = 2 as const;

export type ChatTranscriptScrollSnapshot = {
    readonly schemaVersion: typeof CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION;
    /** Distance from visual bottom, px (forward DOM scrollTop semantics). */
    readonly offsetY: number;
    readonly nearBottom: boolean;
};
