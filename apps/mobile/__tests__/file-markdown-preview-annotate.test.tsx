/**
 * 预览批注接线：Recogito MD-only（annotations 投影；plain 禁用；无插锚 HTML）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {CoreServices} from '@novel-master/core/registry';
import {AnnotateDraftRepository} from '@/lib/repository/annotate-draft/impl/annotate-draft.repository';
import {AnnotateDraftService} from '@/lib/service/chat/impl/annotate-draft.service';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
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
// 树内批注草稿改经登记表取件（Container.get('annotateDraft')）：对象装配改道后两行都
// 零参直造——annotateDraftRepository 槽给仓储行实例（类内现取核心 annotateDraft 行），壳槽给
// 服务行实例（类内现取 annotateDraftRepository 槽）；状态真源是核心 annotateDraft 常驻行
//（跨 runtime 换代保留，resetForTests 直达）。
fakeServices('annotateDraftRepository', new AnnotateDraftRepository());
fakeServices('annotateDraft', new AnnotateDraftService());
// 测试直接触达的状态真源：核心 annotateDraft 行实例（原核心包出口单例随对象装配退役）。
const annotateDraftService = CoreServices.get('annotateDraftService');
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

describe('FileMarkdownPreview annotate wiring (Recogito MD-only)', () => {
    beforeEach(() => {
        mockReadEngine.mockReset();
        mockReadEngine.mockResolvedValue('webview');
        mockRichDocumentWebView.mockClear();
        annotateDraftService.resetForTests();
    });

    afterEach(() => {
        annotateDraftService.resetForTests();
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
        await act(async () => {
            await Promise.resolve();
        });
        const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0];
        expect(last?.annotateEnabled).toBe(false);
    });

    it('MD annotateEnabled 传 annotations + onRecogitoCreate；html 无插锚；chip 可联动', async () => {
        const sessionId = 's-preview-ann';
        const path = '/note.md';
        const content = `---
title: T
---
hello world
`;
        annotateDraftService.add(sessionId, {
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
        await act(async () => {
            await Promise.resolve();
        });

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

        expect(annotateDraftService.chips(sessionId)).toHaveLength(1);
        expect(annotateDraftService.chips(sessionId)[0]?.action).toBe('annotate');
    });

    it('缺 render 坐标的草稿不投影到 annotations', async () => {
        const sessionId = 's-no-render';
        const path = '/note.md';
        const content = `---
title: T
---
hello world
`;
        annotateDraftService.add(sessionId, {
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
        await act(async () => {
            await Promise.resolve();
        });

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
        annotateDraftService.add(sessionId, {
            id: 'a1',
            path,
            originalText: 'hello',
            userAnnotation: '一',
            renderStart: 0,
            renderEnd: 5,
        });
        annotateDraftService.add(sessionId, {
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
        await act(async () => {
            await Promise.resolve();
        });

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
        await act(async () => {
            await Promise.resolve();
        });
        expect(mockRichDocumentWebView.mock.calls.length).toBe(0);
    });

    it('写入 annotate store 后 refreshComposerAnnotateChips 合并进状态条', () => {
        const sessionId = 's-sel-chip';
        const path = '/c.md';
        annotateDraftService.add(sessionId, {
            id: 'from-sel',
            path,
            originalText: 'alpha',
            userAnnotation: 'ok',
        });
        ChatComposerDraft.refreshComposerAnnotateChips(sessionId, annotateDraftService);

        expect(annotateDraftService.chips(sessionId)).toHaveLength(1);
        expect(
            ChatComposerDraft.readState(sessionId).attachments.some(
                a => a.action === 'annotate' && a.path === path,
            ),
        ).toBe(true);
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
        annotateDraftService.add(sessionId, {
            id: 'da',
            path: pathA,
            originalText: 'alpha',
            userAnnotation: '批A',
            renderStart: 0,
            renderEnd: 5,
        });
        annotateDraftService.add(sessionId, {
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

        const propsB = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {
            annotations?: {id: string}[];
        };
        expect(propsB?.annotations?.map(a => a.id)).toEqual(['db']);
    });
});
