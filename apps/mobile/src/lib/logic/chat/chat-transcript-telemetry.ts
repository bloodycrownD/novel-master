/** Dev default on; production off — mirrors chat-list-telemetry pattern. */
export const CHAT_TRANSCRIPT_TELEMETRY_ENABLED = typeof __DEV__ !== 'undefined' ? __DEV__ : false;

import type {ChatTranscriptTelemetryEvent} from '@/lib/model/chat/chat-transcript-telemetry';

export type {ChatTranscriptTelemetryEvent} from '@/lib/model/chat/chat-transcript-telemetry';

export namespace ChatTranscriptTelemetry {
    export function emit(event: ChatTranscriptTelemetryEvent): void {
        if (!CHAT_TRANSCRIPT_TELEMETRY_ENABLED) {
            return;
        }
        console.info('[ChatTranscriptTelemetry]', event.name, event);
    }
}
