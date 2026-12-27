/**
 * T-RG2–T-RG5：Recogito 预览合同（源码契约 + 映射函数）。
 */
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import React from 'react';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {CoreServices} from '@novel-master/core/registry';
import {Tokens} from '@/ui/theme/tokens';
import {fakeServices} from '../test-utils/fake-services';
import {AnnotateDraftRepository} from '@/lib/repository/annotate-draft/impl/annotate-draft.repository';
import {createMemoryComposerDraftService, type MemoryComposerDraftService} from '../test-utils/memory-composer-draft';

type RecogitoSelector = {readonly quote: string; readonly start: number; readonly end: number};
type RecogitoAnnotation = {readonly id: string; readonly target: {readonly selector: readonly RecogitoSelector[]}};
type RecogitoRenderDraft = {readonly id: string; readonly originalText: string; readonly renderStart: number; readonly renderEnd: number};
type RecogitoDraft = {readonly id: string; readonly originalText: string; readonly renderStart?: number; readonly renderEnd?: number};
type RecogitoAnnotationInput =
    | {readonly id?: string; readonly target?: {readonly selector?: readonly {readonly quote?: string; readonly start?: number; readonly end?: number}[]}}
    | null
    | undefined;
type AnnotateRecogitoMapLike = {
    draftToAnnotation(draft: RecogitoRenderDraft): RecogitoAnnotation;
    annotationToDraftFields(annotation: RecogitoAnnotationInput): RecogitoRenderDraft | null;
    draftsToAnnotations(drafts: readonly RecogitoDraft[]): RecogitoAnnotation[];
};
const {AnnotateRecogitoMap} = jest.requireActual<{AnnotateRecogitoMap: AnnotateRecogitoMapLike}>('@web/rich-document/webview/runtime/annotate-recogito-map');

const mockReadEngine = jest.fn(async () => 'webview' as const);

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({appUi: {get: jest.fn()}}),
}));

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
// 树内批注草稿改经登记表取件（Container.get('annotateDraft')）：槽给真服务实例
// （服务改类后零参构造，依赖经类内取值属性现取）；annotateDraftRepository 槽给仓储
// 行实例——核心 composerDraftService 行注入内存替身（批注已并入整份草稿持久化），
// 与测试数据准备共享同一份状态真源（spec §10.1）。
const composerDraftCoreService: MemoryComposerDraftService = createMemoryComposerDraftService();
CoreServices.install({composerDraftService: composerDraftCoreService});
fakeServices('annotateDraftRepository', new AnnotateDraftRepository());
fakeServices('annotateDraft', new (require('../src/lib/service/chat/impl/annotate-draft.service').AnnotateDraftService)());
fakeServices('vfsMarkdownPreview', {default: () => 'webview' as const, read: (...args: unknown[]) => mockReadEngine(...(args as []))});

/** 批注异步重读的尾巴排空：两个宏任务边界让 effect 链落定。 */
async function flushDraftLoad(): Promise<void> {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
    });
}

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
            ...props,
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
    prepareTranscriptRichHtml: (md: string) => `<div class="clean">${md}</div>`,
};
    return {...legacy, TranscriptRichHtml: {prepare: legacy.prepareTranscriptRichHtml}};
});

import {FileMarkdownPreview} from '@/components/vfs/FileMarkdownPreview';
import {RichDocumentWebView} from '@/ui/webview-host/rich-document/RichDocumentWebView';

const mockRichDocumentWebView = RichDocumentWebView as jest.MockedFunction<
    typeof RichDocumentWebView
>;

const tokens = {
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

function readSrc(relFromSrc: string): string {
    return readFileSync(join(__dirname, '..', 'src', relFromSrc), 'utf8');
}

describe('T-RG2 无插锚预览主路径', () => {
    it('RichDocumentWebView 无 DOM 搜字 fallback 开关', () => {
        const src = readSrc('ui/webview-host/rich-document/RichDocumentWebView.tsx');
        expect(src).not.toMatch(/NM_ANNOTATE_DOM_SEARCH_FALLBACK/);
        expect(src).not.toMatch(/setNmAnnotateDomSearchFallbackForTests/);
        expect(src).not.toMatch(/setPreviewAnnotateDomSearchFallbackForTests/);
    });

    it('annotate.ts 不走 applyAnnotateMarks / __NM_ANNOTATE_DOM_SEARCH_FALLBACK__', () => {
        const src = readSrc('web/rich-document/webview/runtime/annotate.ts');
        expect(src).not.toMatch(
            /applyAnnotateMarks\s*\(|from\s+['"][^'"]*annotate-marks/,
    );
    expect(src).not.toMatch(/__NM_ANNOTATE_DOM_SEARCH_FALLBACK__/);
    expect(src).not.toMatch(/isAnnotateDomSearchFallbackEnabled/);
  });

  it('MD 预览 html 为干净渲染，不含 nm-annotate-anchor', async () => {
    mockReadEngine.mockResolvedValue('webview');
    mockRichDocumentWebView.mockClear();
    composerDraftCoreService.drafts.clear();
    const sessionId = 's-rg2';
    const path = '/a.md';
    const content = 'hello world\n';
    await composerDraftCoreService.addAnnotate(sessionId, {
      id: 'x',
      path,
      originalText: 'hello',
      userAnnotation: 'n',
      renderStart: 0,
      renderEnd: 5,
    });
    await act(async () => {
      TestRenderer.create(
        <FileMarkdownPreview
          path={path}
          content={content}
          tokens={tokens}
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
    expect(String(last.html ?? '')).toContain('hello world');
    expect(String(last.html ?? '')).not.toContain('nm-annotate-anchor');
    expect(String(last.html ?? '')).not.toContain('data-annotate-id');
    composerDraftCoreService.drafts.clear();
  });
});

describe('T-RG3 Mobile Recogito 初始化与草稿映射接线', () => {
  it('main.ts 含 createTextAnnotator、annotatingEnabled=false 与 destroy', () => {
    const annotate = readSrc('web/rich-document/webview/runtime/annotate.ts');
    const main = readSrc('web/rich-document/webview/main.ts');
    expect(annotate).toContain('createTextAnnotator');
    expect(annotate).toMatch(/annotatingEnabled:\s*false/);
    expect(annotate).toContain('setAnnotations');
    expect(annotate).toContain('destroy');
    expect(annotate).toContain('draftsToAnnotations');
    expect(annotate).not.toMatch(/\.on\(\s*['"]createAnnotation['"]/);
    expect(main).toContain('Annotate.refreshAfterDocument');
    expect(main).toContain('Annotate.destroy');
  });

  it('setDocument 自增序号：连续刷新时旧异步链不按中间态重建 Recogito', () => {
    const main = readSrc('web/rich-document/webview/main.ts');
    // 每轮自增 + finally 里序号过期则放弃刷新（防 Recogito 按中间态建层）
    // （setDocumentSeq 被 R3 收编进 documentSeq 对象槽——正则对齐新形态，断言意图不变）
    expect(main).toMatch(/\+\+documentSeq\.counter/);
    expect(main).toMatch(
      /seq !== documentSeq\.counter[\s\S]*?Annotate\.refreshAfterDocument/,
    );
  });

  it('MD annotateEnabled 向 WebView 传 annotations（render 坐标）', async () => {
    mockReadEngine.mockResolvedValue('webview');
    mockRichDocumentWebView.mockClear();
    composerDraftCoreService.drafts.clear();
    const sessionId = 's-rg3';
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
    await act(async () => {
      await Promise.resolve();
    });
    const last = mockRichDocumentWebView.mock.calls.at(-1)?.[0] as {
      annotateEnabled?: boolean;
      annotations?: {id: string; renderStart: number; renderEnd: number}[];
      onRecogitoCreate?: unknown;
    };
    expect(last.annotateEnabled).toBe(true);
    expect(typeof last.onRecogitoCreate).toBe('function');
    expect(last.annotations).toEqual([
      {
        id: 'a1',
        originalText: 'hello',
        renderStart: 0,
        renderEnd: 5,
      },
    ]);
    composerDraftCoreService.drafts.clear();
  });
});

describe('T-RG4 plain 无批注', () => {
  beforeEach(() => {
    mockReadEngine.mockReset();
    mockReadEngine.mockResolvedValue('webview');
    mockRichDocumentWebView.mockClear();
    composerDraftCoreService.drafts.clear();
  });

  afterEach(() => {
    composerDraftCoreService.drafts.clear();
  });

  it('txt Tab 即使 annotateEnabled 也不挂 RichDocumentWebView / Recogito', async () => {
    const sessionId = 's-rg4';
    await composerDraftCoreService.addAnnotate(sessionId, {
      id: 'a1',
      path: '/note.md',
      originalText: 'hello',
      userAnnotation: 'x',
      renderStart: 0,
      renderEnd: 5,
    });
    await act(async () => {
      TestRenderer.create(
        <FileMarkdownPreview
          path="/note.md"
          content={'hello\n'}
          tokens={tokens}
          renderKind="txt"
          annotateEnabled
          sessionId={sessionId}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockRichDocumentWebView.mock.calls.length).toBe(0);
  });

  it('FileMarkdownPreview 源码：txt 分支不传 annotate / 无 collect', () => {
    const src = readSrc('components/vfs/FileMarkdownPreview.tsx');
    expect(src).toMatch(/plain\/文本 Tab：禁用批注/);
    expect(src).not.toMatch(/annotateCollectMode/);
    expect(src).not.toMatch(/onAnnotateCollect/);
  });

  it('RichDocumentWebView 挂 复制/批注菜单；划词不自动建批注', () => {
    const src = readSrc('ui/webview-host/rich-document/RichDocumentWebView.tsx');
    const annotate = readSrc('web/rich-document/webview/runtime/annotate.ts');
    expect(src).toMatch(/menuItems/);
    expect(src).toMatch(/RICH_DOCUMENT_ANNOTATE_MENU_ITEMS/);
    expect(src).toMatch(/__nmCollectRecogitoSelection/);
    expect(annotate).toMatch(/annotatingEnabled:\s*false/);
  });
});

describe('T-RG5 Recogito ↔ draft 字段映射', () => {
  it('draftToRecogitoAnnotation 写出 quote/start/end', () => {
    const ann = AnnotateRecogitoMap.draftToAnnotation({
      id: 'd1',
      originalText: 'muse',
      renderStart: 48,
      renderEnd: 52,
    });
    expect(ann.id).toBe('d1');
    expect(ann.target.selector[0]).toEqual({
      quote: 'muse',
      start: 48,
      end: 52,
    });
  });

  it('recogitoAnnotationToDraftFields 读回一致', () => {
    const fields = AnnotateRecogitoMap.annotationToDraftFields({
      id: 'tmp-1',
      target: {
        selector: [{quote: 'Tell me', start: 10, end: 17}],
      },
    });
    expect(fields).toEqual({
      id: 'tmp-1',
      originalText: 'Tell me',
      renderStart: 10,
      renderEnd: 17,
    });
  });

  it('非法区间返回 null；缺 render 坐标的草稿不投影', () => {
    expect(
      AnnotateRecogitoMap.annotationToDraftFields({
        id: 'x',
        target: {selector: [{quote: 'a', start: 5, end: 5}]},
      }),
    ).toBeNull();
    expect(
      AnnotateRecogitoMap.draftsToAnnotations([
        {
          id: 'old',
          originalText: 'a',
          renderStart: undefined,
          renderEnd: undefined,
        },
        {id: 'ok', originalText: 'hi', renderStart: 0, renderEnd: 2},
      ]),
    ).toEqual([
      AnnotateRecogitoMap.draftToAnnotation({
        id: 'ok',
        originalText: 'hi',
        renderStart: 0,
        renderEnd: 2,
      }),
    ]);
  });
});
