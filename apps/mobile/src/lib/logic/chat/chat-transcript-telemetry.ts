/** Dev default on; production off — mirrors chat-list-telemetry pattern. */
export const CHAT_TRANSCRIPT_TELEMETRY_ENABLED = typeof __DEV__ !== 'undefined' ? __DEV__ : false;

import type {ChatTranscriptTelemetryEvent} from '@/lib/model/chat/chat-transcript-telemetry';

export type {ChatTranscriptTelemetryEvent} from '@/lib/model/chat/chat-transcript-telemetry';

export const ChatTranscriptTelemetry = {
    // 排查打点已删（console.info）：emit 保留为 __DEV__ 门控的挂点，
    // 调用面在范围外的宿主组件里，行为退化为 no-op。
    emit: (event: ChatTranscriptTelemetryEvent): void => {
        if (!CHAT_TRANSCRIPT_TELEMETRY_ENABLED) {
            return;
        }
    },
} as const;
