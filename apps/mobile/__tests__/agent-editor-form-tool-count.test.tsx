/**
 * T-AG5：AgentEditorForm 内置工具计数文案（行为断言）。
 *
 * 计数取 BUILTIN_TOOL_CATALOG.length（自动为 12），但 i18n 文案里的
 * 工具枚举串是硬编码，锁住「12 个」与名单含 mcp、curl，防止后续加内置
 * 工具时漏改。
 * tools/G-3：改 TestRenderer 渲染 default 模式断实际展示文案，
 * 等价重构（挪文案、改结构）不再碎。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {UiHost, treeText} from './helpers/ui-test-utils';

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: jest.fn()})}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: {text: '#111', textSecondary: '#666', textTertiary: '#999', surface: '#fff', surfaceVariant: '#eee', border: '#ccc', borderLight: '#ddd', primary: '#007aff', alwaysWhite: '#fff', radiusFull: 999}})}));

import {AgentEditorToolsSection} from '@/lib/components/agents/agent-editor/AgentEditorToolsSection';

function renderMode(mode: 'default' | 'allow' | 'deny'): string {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <UiHost>
                <AgentEditorToolsSection toolsMode={mode} onToolsModeChange={jest.fn()} toolsSelected={[]} onToolsSelectedChange={jest.fn()} />
            </UiHost>,
        );
    });
    return treeText(renderer.root);
}

describe('AgentEditorForm builtin tools hint (T-AG5)', () => {
    it('默认模式展示提示文案计 12 个且名单含 mcp 与 curl（T-MO4）', () => {
        const text = renderMode('default');
        expect(text).toContain('未配置时使用全部内置工具（12 个）');
        expect(text).toContain('task、read、write、edit、fs、glob、grep、skill、agent、curl、search、mcp。');
    });

    it('不再残留 8 / 10 / 11 个的旧计数', () => {
        const text = renderMode('default');
        expect(text).not.toContain('全部内置工具（8');
        expect(text).not.toContain('全部内置工具（10');
        expect(text).not.toContain('全部内置工具（11');
    });
});
