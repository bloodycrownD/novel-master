/**
 * 引擎开关退役后的口径（chat-webview-unify Step 8 / Q1，2026-10-01 拍板）。
 *
 * 契约两条：**键照读**（`chatTranscriptEngine` 这个 KKV 键仍被读一次，
 * 让它有个显式消费点，别被后人当成漏改）、**值一律忽略**（历史版本写入的
 * `legacy-rn` 也照样按 `webview` 走）。
 *
 * 替身写法（对象装配改道，原直构 ChatTranscriptEngine + 字面量假 deps）：
 * uiPref 假件登记进登记表后取 chatTranscriptEngine 行（类内取值属性调用时现取）。
 */
import {Container} from '@/lib/container';

describe('chat-transcript-engine（legacy-rn 已退役）', () => {
    it('默认恒为 webview', () => {
        Container.register('uiPrefRepository', {readEnumPref: jest.fn()} as never);
        expect(Container.get('chatTranscriptEngine').default()).toBe('webview');
    });

    it('KKV 留着 legacy-rn 也按 webview 走（值忽略），且引擎键被读一次', async () => {
        const uiPref = {
            readEnumPref: jest.fn(async () => 'legacy-rn' as const),
        };
        Container.register('uiPrefRepository', uiPref as never);
        expect(await Container.get('chatTranscriptEngine').read()).toBe('webview');
        // 键仍被读：读动作保留是为了留消费点，不是死代码（fold 后键名走 readEnumPref 实参）。
        expect(uiPref.readEnumPref).toHaveBeenCalledWith('chatTranscriptEngine', expect.anything(), 'webview');
    });

    it('readEnumPref 回落什么值都丢弃，恒返回 webview', async () => {
        Container.register('uiPrefRepository', {readEnumPref: jest.fn(async () => 'legacy-rn' as const)} as never);
        expect(
            await Container.get('chatTranscriptEngine').read(),
        ).toBe('webview');
        Container.register('uiPrefRepository', {readEnumPref: jest.fn(async () => 'webview' as const)} as never);
        expect(
            await Container.get('chatTranscriptEngine').read(),
        ).toBe('webview');
    });
});
