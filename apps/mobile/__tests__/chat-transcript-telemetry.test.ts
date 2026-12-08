import {CHAT_TRANSCRIPT_TELEMETRY_ENABLED, ChatTranscriptTelemetry} from '@/lib/logic/chat/chat-transcript-telemetry'

describe('chat-transcript-telemetry', () => {
    const infoSpy = jest
        .spyOn(console, 'info')
        .mockImplementation(() => undefined);

    afterEach(() => {
        infoSpy.mockClear();
    });

    afterAll(() => {
        infoSpy.mockRestore();
    });

    it('emit 零 console 输出（排查打点已退役，挂点不得复辟）', () => {
        ChatTranscriptTelemetry.emit({
            name: 'transcript_ready',
            sessionKey: 'p:s',
            rowCount: 3,
            hasInitialScroll: false,
            defaultScrollToBottom: true,
        });
        ChatTranscriptTelemetry.emit({
            name: 'scroll_restore',
            mode: 'offset',
            offsetY: 120,
            nearBottom: false,
        });
        expect(infoSpy).not.toHaveBeenCalled();
    });

    it('emit prepend_detected 零 console 输出（legacy_cache_discarded 事件已随 legacy 引擎退役删除）', () => {
        ChatTranscriptTelemetry.emit({
            name: 'prepend_detected',
            prependedCount: 2,
            wasNearBottom: false,
            offsetYBefore: 88,
        });
        expect(infoSpy).not.toHaveBeenCalled();
    });

    it('emit menu_open 零 console 输出（排查打点已退役）', () => {
        ChatTranscriptTelemetry.emit({name: 'menu_open'});
        expect(infoSpy).not.toHaveBeenCalled();
    });
});
