import {COMPOSER_INPUT_BRIDGE_VERSION, composerInputBridge} from '@/lib/hooks/chat/ComposerInputBridge';
import type {ComposerInputToHostMessage, HostToComposerInputMessage} from '@/lib/hooks/chat/ComposerInputBridge';
// 单源一致性：web 侧模型（webview bundle 打包真源）同文件参与断言。
// 用 require 避开 mobile tsconfig 对 src/web/** 的 exclude 引用误报。
const {BRIDGE_V} = require('@web/composer-input/webview/runtime/model') as {BRIDGE_V: number};

type InitMessage = Extract<HostToComposerInputMessage, {type: 'init'}>;

function expectInit(message: HostToComposerInputMessage): InitMessage {
    if (message.type !== 'init') {
        throw new Error(`期望 init 消息，实际为 ${message.type}`);
    }
    return message;
}

const THEME = {
    background: '#ffffff',
    text: '#111111',
    textSecondary: '#666666',
    primary: '#0066cc',
    primaryMuted: '#0066cc22',
    selection: '#0066cc33',
} as const;

const METRICS = {
    fontSize: 16,
    lineHeight: 22,
    paddingH: 4,
    paddingV: 6,
    minHeight: 56,
    maxHeight: 160,
} as const;

describe('composer-input-bridge', () => {
    it('T-CB1：双端 BRIDGE_V 一致（RN 常量 = web 模型）', () => {
        expect(COMPOSER_INPUT_BRIDGE_VERSION).toBe(1);
        expect(BRIDGE_V).toBe(COMPOSER_INPUT_BRIDGE_VERSION);
    });

    it('T-CB2：RN→Web init 信封往返（含 mode/disabled/metrics/placeholder）', () => {
        const message = {
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'init' as const,
            payload: {
                mode: 'composer-token' as const,
                disabled: true,
                theme: THEME,
                metrics: METRICS,
                placeholder: '问点什么…',
            },
        };
        const parsed = expectInit(composerInputBridge.decodeToClient(composerInputBridge.encodeToClient(message)));
        expect(parsed).toEqual(message);
        expect(parsed.payload.mode).toBe('composer-token');
        expect(parsed.payload.disabled).toBe(true);
        expect(parsed.payload.metrics.maxHeight).toBe(160);
    });

    it('T-CB2：宏模式 init 载荷 maxHeight=null（chat 全屏不限高语义）', () => {
        const message = {
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'init' as const,
            payload: {
                mode: 'prompt-macro' as const,
                disabled: false,
                theme: THEME,
                metrics: {...METRICS, maxHeight: null},
                placeholder: '',
            },
        };
        const parsed = expectInit(composerInputBridge.decodeToClient(composerInputBridge.encodeToClient(message)));
        expect(parsed.payload.metrics.maxHeight).toBeNull();
        expect(parsed.payload.mode).toBe('prompt-macro');
    });

    it('T-CB2：RN→Web setText 往返（带与不带 selection 两态）', () => {
        const withSelection = {
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'setText' as const,
            payload: {text: '看 @src/a.ts', selectionStart: 12, selectionEnd: 12},
        };
        expect(
            composerInputBridge.decodeToClient(composerInputBridge.encodeToClient(withSelection)),
        ).toEqual(withSelection);

        const withoutSelection = {
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'setText' as const,
            payload: {text: ''},
        };
        expect(
            composerInputBridge.decodeToClient(composerInputBridge.encodeToClient(withoutSelection)),
        ).toEqual(withoutSelection);
    });

    it('T-CB2：RN→Web setSelection / setDisabled / themeUpdate / blur 往返', () => {
        const messages: HostToComposerInputMessage[] = [
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'setSelection',
                payload: {start: 0, end: 0},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'setDisabled',
                payload: {disabled: false},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'themeUpdate',
                payload: {theme: THEME},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'blur',
                payload: {},
            },
        ];
        for (const message of messages) {
            expect(
                composerInputBridge.decodeToClient(composerInputBridge.encodeToClient(message)),
            ).toEqual(message);
        }
    });

    it('T-CB3：Web→RN 全消息往返（ready/change/selectionChange/focus/blur/heightChange）', () => {
        const messages: ComposerInputToHostMessage[] = [
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'ready',
                payload: {version: 1},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'change',
                payload: {text: '你好 @a.rb'},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'selectionChange',
                payload: {start: 3, end: 8},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'focus',
                payload: {},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'blur',
                payload: {},
            },
            {
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'heightChange',
                payload: {height: 78},
            },
        ];
        for (const message of messages) {
            expect(
                composerInputBridge.decodeToHost(composerInputBridge.encodeToHost(message)),
            ).toEqual(message);
        }
    });

    it('T-CB4：坏信封一律抛错（宿主 try/catch 静默丢弃）', () => {
        // v 不符
        expect(() =>
            composerInputBridge.decodeToHost(
                JSON.stringify({v: 99, type: 'change', payload: {text: 'x'}}),
            ),
        ).toThrow(/version/i);
        expect(() =>
            composerInputBridge.decodeToClient(
                JSON.stringify({v: 2, type: 'init', payload: {}}),
            ),
        ).toThrow(/version/i);
        // type 缺失
        expect(() =>
            composerInputBridge.decodeToHost(
                JSON.stringify({v: COMPOSER_INPUT_BRIDGE_VERSION, payload: {}}),
            ),
        ).toThrow(/shape/i);
        expect(() =>
            composerInputBridge.decodeToClient(
                JSON.stringify({v: COMPOSER_INPUT_BRIDGE_VERSION, payload: {}}),
            ),
        ).toThrow(/shape/i);
        // payload 非对象
        expect(() =>
            composerInputBridge.decodeToHost(
                JSON.stringify({v: COMPOSER_INPUT_BRIDGE_VERSION, type: 'change'}),
            ),
        ).toThrow(/shape/i);
        // 数组信封（非 record → v 校验即败）
        expect(() => composerInputBridge.decodeToHost('[]')).toThrow(/version|shape/i);
        // JSON 坏
        expect(() => composerInputBridge.decodeToHost('{oops')).toThrow();
        expect(() => composerInputBridge.decodeToClient('not-json')).toThrow();
    });
});
