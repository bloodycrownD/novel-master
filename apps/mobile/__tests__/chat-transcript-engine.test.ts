/**
 * 引擎开关退役后的口径（chat-webview-unify Step 8 / Q1，2026-10-01 拍板）。
 *
 * 契约两条：**键照读**（`chatTranscriptEngine` 这个 KKV 键仍被读一次，
 * 让它有个显式消费点，别被后人当成漏改）、**值一律忽略**（历史版本写入的
 * `legacy-rn` 也照样按 `webview` 走）。
 *
 * 替身写法（spec service-composition §10.2）：直调 createChatTranscriptEngine 工厂 +
 * 字面量假 deps，不经 runtime / holder。
 */
import {createChatTranscriptEngine} from '@/lib/service/chat/impl/chat-transcript-engine.service';
import type {ChatTranscriptEngineDeps} from '@/lib/service/chat/port/chat-transcript-engine.port';

describe('chat-transcript-engine（legacy-rn 已退役）', () => {
    it('默认恒为 webview', () => {
        expect(createChatTranscriptEngine({uiPref: {readEnumPref: jest.fn()}} as unknown as ChatTranscriptEngineDeps).default()).toBe('webview');
    });

    it('KKV 留着 legacy-rn 也按 webview 走（值忽略），且引擎键被读一次', async () => {
        const uiPref = {
            readEnumPref: jest.fn(async () => 'legacy-rn' as const),
        };
        expect(await createChatTranscriptEngine({uiPref} as unknown as ChatTranscriptEngineDeps).read()).toBe('webview');
        // 键仍被读：读动作保留是为了留消费点，不是死代码（fold 后键名走 readEnumPref 实参）。
        expect(uiPref.readEnumPref).toHaveBeenCalledWith('chatTranscriptEngine', expect.anything(), 'webview');
    });

    it('readEnumPref 回落什么值都丢弃，恒返回 webview', async () => {
        expect(
            await createChatTranscriptEngine({uiPref: {readEnumPref: jest.fn(async () => 'legacy-rn' as const)}} as unknown as ChatTranscriptEngineDeps).read(),
        ).toBe('webview');
        expect(
            await createChatTranscriptEngine({uiPref: {readEnumPref: jest.fn(async () => 'webview' as const)}} as unknown as ChatTranscriptEngineDeps).read(),
        ).toBe('webview');
    });
});
