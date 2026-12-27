/**
 * 预览批注接线：Recogito MD-only（annotations 投影；plain 禁用；无插锚 HTML）。
 * 批注真源在核心 ComposerDraftService（内存替身注入），组件挂载/订阅信号后异步重读。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {CoreServices} from '@novel-master/core/registry';
import {AnnotateDraftRepository} from '@/lib/repository/annotate-draft/impl/annotate-draft.repository';
import {AnnotateDraftService} from '@/lib/service/chat/impl/annotate-draft.service';
import {createMemoryComposerDraftService, type MemoryComposerDraftService} from '../test-utils/memory-composer-draft';
import type {VfsMarkdownPreviewEngine} from '@/lib/service/files';
import {Tokens, type ThemeTokens} from '@/ui/theme/tokens';
import {fakeServices} from '../test-utils/fake-services';

const mockReadEngine = jest.fn<() => Promise<VfsMarkdownPreviewEngine>>(async () => 'webview');

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({appUi: {get: jest.fn()}}),
}));

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// 树内批注草稿改经登记表取件：annotateDraftRepository 槽给仓储行实例（类内现取核心
// composerDraftService 行），壳槽给服务行实例；状态真源是注入的内存替身（install 后
// 每代取到的都是它）。
const composerDraftCoreService: MemoryComposerDraftService = createMemoryComposerDraftService();
fakeServices('annotateDraftRepository', new AnnotateDraftRepository());
fakeServices('annotateDraft', new AnnotateDraftService());
fakeServices('vfsMarkdownPreview', {default: () => 'webview' as const, read: (...args: unknown[]) => mockReadEngine(...(args as []))});

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (cb: () => void) => cb(),
    useIsFocused: () => true,
}));

jest.mock('@/ui/webview-host/rich-document/RichDocumentWebView', () => ({
    RichDocumentWebView: jest.fn((props: Record<string, unknown>) => {
        const React = require('react');
        const {View} = require('react-native');
        return React.createElement(View, {
            testID: 'rich-document-webview',
            annotateEnabled: props.annotateEnabled,
            annotations: props.annotations,
        });
    }),
}));

jest.mock('@/components/chat/MessageEditModal', () => ({
    MessageEditModal: () => null,
}));

jest.mock('@/ui/vfs-file-manager/AnnotatePickModal', () => ({
    AnnotatePickModal: () => null,
}));

jest.mock('@/lib/logic/rich-content/sanitize-rich-html', () => {
    const legacy = {
    sanitizeRichHtml: (html: string) => html,
};
    return {...legacy, SanitizeRichHtml: {sanitize: legacy.sanitizeRichHtml}};
});

jest.mock('@/lib/logic/rich-content/prepare-transcript-rich-html', () => {
    const legacy = {
    prepareTranscriptRichHtml: (md: string) => `<div>${md}</div>`,
};
    return {...legacy, TranscriptRichHtml: {prepare: legacy.prepareTranscriptRichHtml}};
});

import {FileMarkdownPreview} from '@/components/vfs/FileMarkdownPreview';
import {RichDocumentWebView} from '@/ui/webview-host/rich-document/RichDocumentWebView';

const mockRichDocumentWebView = RichDocumentWebView as jest.MockedFunction<
    typeof RichDocumentWebView
>;

const tokens: ThemeTokens = {
    ...Tokens.forMode('light'),
    background: '#000',
    surface: '#111',
    bgSecondary: '#222',
    border: '#333',
    borderLight: '#444',
    text: '#fff',
    textSecondary: '#aaa',
    primary: '#08f',
    danger: '#f00',
    textTertiary: '#666',
};

/** 批注异步重读的尾巴排空：两个宏任务边界让 effect 链落定。 */
async function flushDraftLoad(): Promise<void> {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
    });
}

describe('FileMarkdownPreview annotate wiring (Recogito MD-only)', () => {
    beforeEach(() => {
        CoreServices.install({composerDraftService: composerDraftCoreService});
        mockReadEngine.mockReset();
        mockReadEngine.mockResolvedValue('webview');
        mockRichDocumentWebView.mockClear();
        composerDraftCoreService.drafts.clear();
    });

    afterEach(() => {
        composerDraftCoreService.drafts.clear();
    });

    it('annotateEnabled=false 不传批注 props', async () => {
        const content = `---
title: T
---
body here
`;
        await act(async () => {
            TestRenderer.create(
                <FileMarkdownPreview
                    path="/n.md"
                    content={content}
                    tokens={tokens}
                    annotateEnabled={false}
                />,
            );
        });
        await flushDraftLoad();
        const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0];
        expect(last?.annotateEnabled).toBe(false);
    });

    it('MD annotateEnabled 传 annotations + onRecogitoCreate；html 无插锚；chip 可投影', async () => {
        const sessionId = 's-preview-ann';
        const path = '/note.md';
        const content = `---
title: T
---
hello world
`;
        await composerDraftCoreService.addAnnotate(sessionId, {
            id: 'a1',
            path,
            originalText: 'hello',
            userAnnotation: '备注',
            renderStart: 0,
            renderEnd: 5,
        });

        await act(async () => {
            TestRenderer.create(
                <FileMarkdownPreview
                    path={path}
                    content={content}
                    tokens={tokens}
                    renderKind="markdown"
                    annotateEnabled
                    sessionId={sessionId}
                />,
            );
        });
        await flushDraftLoad();

        const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as Record<
            string,
            unknown
        >;
        expect(last?.annotateEnabled).toBe(true);
        expect(typeof last?.onRecogitoCreate).toBe('function');
        expect(last?.onAnnotateCollect).toBeUndefined();
        expect(last?.annotations).toEqual([
            {
                id: 'a1',
                originalText: 'hello',
                renderStart: 0,
                renderEnd: 5,
            },
        ]);
        expect(String(last?.html ?? '')).not.toContain('data-annotate-id');
        expect(String(last?.html ?? '')).not.toContain('nm-annotate-anchor');

        const chips = await composerDraftCoreService.annotateChips(sessionId);
        expect(chips.value).toHaveLength(1);
        expect(chips.value[0]?.action).toBe('annotate');
    });

    it('缺 render 坐标的草稿不投影到 annotations', async () => {
        const sessionId = 's-no-render';
        const path = '/note.md';
        const content = `---
title: T
---
hello world
`;
        await composerDraftCoreService.addAnnotate(sessionId, {
            id: 'legacy',
            path,
            originalText: 'hello',
            userAnnotation: '旧稿',
            startOffset: content.indexOf('hello'),
            endOffset: content.indexOf('hello') + 5,
        });

        await act(async () => {
            TestRenderer.create(
                <FileMarkdownPreview
                    path={path}
                    content={content}
                    tokens={tokens}
                    renderKind="markdown"
                    annotateEnabled
                    sessionId={sessionId}
                />,
            );
        });
        await flushDraftLoad();

        const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as Record<
            string,
            unknown
        >;
        expect(last?.annotateEnabled).toBe(true);
        expect(last?.annotations).toEqual([]);
        expect(String(last?.html ?? '')).not.toContain('data-annotate-id');
    });

    it('同文多条均按 render 坐标投影（同源 id）', async () => {
        const sessionId = 's-same-text';
        const path = '/note.md';
        const content = `---
title: T
---
hello world hello
`;
        await composerDraftCoreService.addAnnotate(sessionId, {
            id: 'a1',
            path,
            originalText: 'hello',
            userAnnotation: '一',
            renderStart: 0,
            renderEnd: 5,
        });
        await composerDraftCoreService.addAnnotate(sessionId, {
            id: 'a2',
            path,
            originalText: 'hello',
            userAnnotation: '二',
            renderStart: 12,
            renderEnd: 17,
        });

        await act(async () => {
            TestRenderer.create(
                <FileMarkdownPreview
                    path={path}
                    content={content}
                    tokens={tokens}
                    renderKind="markdown"
                    annotateEnabled
                    sessionId={sessionId}
                />,
            );
        });
        await flushDraftLoad();

        const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {
            annotations?: {id: string}[];
            html?: string;
        };
        expect(last?.annotations?.map(a => a.id)).toEqual(['a1', 'a2']);
        expect(String(last?.html ?? '')).not.toContain('data-annotate-id');
    });

    it('txt + annotateEnabled 不挂 RichDocumentWebView（plain 禁用批注）', async () => {
        await act(async () => {
            TestRenderer.create(
                <FileMarkdownPreview
                    path="/a.txt"
                    content="plain text body"
                    tokens={tokens}
                    renderKind="txt"
                    annotateEnabled
                    sessionId="s-txt"
                />,
            );
        });
        await flushDraftLoad();
        expect(mockRichDocumentWebView.mock.calls.length).toBe(0);
    });

    it('订阅信号到达后重读：新增批注进 annotations', async () => {
        const sessionId = 's-signal';
        const path = '/c.md';
        const content = `---
title: T
---
alpha text
`;
        let root: TestRenderer.ReactTestRenderer;
        await act(async () => {
            root = TestRenderer.create(
                <FileMarkdownPreview
                    path={path}
                    content={content}
                    tokens={tokens}
                    renderKind="markdown"
                    annotateEnabled
                    sessionId={sessionId}
                />,
            );
        });
        await flushDraftLoad();
        expect(mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {annotations?: unknown[]}).toMatchObject({annotations: []});

        // 组件外写批注（核心广播）→ 订阅置 draftTick → effect 重读。
        await act(async () => {
            await composerDraftCoreService.addAnnotate(sessionId, {
                id: 'from-sel',
                path,
                originalText: 'alpha',
                userAnnotation: 'ok',
                renderStart: 0,
                renderEnd: 5,
            });
        });
        await flushDraftLoad();

        const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {annotations?: {id: string}[]};
        expect(last?.annotations?.map(a => a.id)).toEqual(['from-sel']);
    });

    it('T-UL1: 同 session 两 path 草稿，切换 preview 时仅当前 path 进 annotations', async () => {
        const sessionId = 's-ul1-multi-path';
        const pathA = '/a.md';
        const pathB = '/b.md';
        const contentA = `---
title: A
---
alpha text
`;
        const contentB = `---
title: B
---
beta text
`;
        await composerDraftCoreService.addAnnotate(sessionId, {
            id: 'da',
            path: pathA,
            originalText: 'alpha',
            userAnnotation: '批A',
            renderStart: 0,
            renderEnd: 5,
        });
        await composerDraftCoreService.addAnnotate(sessionId, {
            id: 'db',
            path: pathB,
            originalText: 'beta',
            userAnnotation: '批B',
            renderStart: 0,
            renderEnd: 4,
        });

        let root: TestRenderer.ReactTestRenderer;
        await act(async () => {
            root = TestRenderer.create(
                <FileMarkdownPreview
                    path={pathA}
                    content={contentA}
                    tokens={tokens}
                    renderKind="markdown"
                    annotateEnabled
                    sessionId={sessionId}
                />,
            );
        });
        await flushDraftLoad();

        const propsA = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {
            annotations?: {id: string}[];
            html?: string;
        };
        expect(propsA?.annotations?.map(a => a.id)).toEqual(['da']);
        expect(String(propsA?.html ?? '')).not.toContain('data-annotate-id="db"');

        mockRichDocumentWebView.mockClear();

        await act(async () => {
            root!.update(
                <FileMarkdownPreview
                    path={pathB}
                    content={contentB}
                    tokens={tokens}
                    renderKind="markdown"
                    annotateEnabled
                    sessionId={sessionId}
                />,
            );
        });
        await flushDraftLoad();

        const propsB = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {
            annotations?: {id: string}[];
        };
        expect(propsB?.annotations?.map(a => a.id)).toEqual(['db']);
    });
});
