/**
 * T-BB-04：URI helper + WebView 必配 props 矩阵（静态断言）。
 *
 * composer-native-2026-10 Step 5 起 chat-transcript 恢复独立包且成为对话宿主的
 * 加载源（Step 2 建包、Step 5 切源）；Step 6 合成包退役，chat-conversation 的
 * helper 与断言面随之移除，转录侧只认 chat-transcript。
 */
import React from 'react';
import {Platform} from 'react-native';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ChatConversationWebView} from '@/components/chat/ChatConversationWebView';
import {RichDocumentWebView} from '@/ui/webview-host/rich-document/RichDocumentWebView';
import {CodeEditorWebView} from '@/ui/webview-host/code-editor/CodeEditorWebView';
import {RICH_DOCUMENT_WEBVIEW_PACKAGE_ID} from '@/lib/logic/webview-host/rich-document/uri';
import {CODE_EDITOR_WEBVIEW_PACKAGE_ID} from '@/lib/logic/webview-host/code-editor/uri';
import {CHAT_TRANSCRIPT_WEBVIEW_PACKAGE_ID} from '@/lib/logic/webview-host/chat-transcript/uri';
import {WebviewAssetUri} from '@/lib/platform/webview-asset-uri'

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            borderLight: '#222',
            textSecondary: '#ccc',
            primary: '#08f',
            text: '#fff',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            borderLight: '#222',
            textSecondary: '#ccc',
            primary: '#08f',
            text: '#fff',
        },
    }),
}));

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn(), getString: jest.fn(async () => '')},
}));

// mermaid 全屏返回键自注册用（RichDocumentWebView 组件不在 NavigationContainer 内渲染）
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({isFocused: () => true}),
    useFocusEffect: () => {},
}));

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: {
        fs: {
            dirs: {MainBundleDir: '/App/NovelMaster.app'},
        },
    },
}));

describe('WebView URI load (T-BB-04)', () => {
    const originalOs = Platform.OS;
    /**
   * 已挂载树：用例结束必须卸载。宿主的 8s ready 兜底计时器靠卸载清场，
   * 留着会在环境拆除后到期，回调里的 AppState 惰性 require 再炸一次 Jest 进程。
   */
    const mounted: TestRenderer.ReactTestRenderer[] = [];

    afterEach(async () => {
        while (mounted.length > 0) {
            const tree = mounted.pop()!;
            await act(async () => {
                tree.unmount();
            });
        }
        Object.defineProperty(Platform, 'OS', {
            configurable: true,
            get: () => originalOs,
        });
    });

    describe('URI helper', () => {
        it('Android 恒返回 android_asset 定案串', () => {
            Object.defineProperty(Platform, 'OS', {
                configurable: true,
                get: () => 'android',
            });
            expect(WebviewAssetUri.getWebViewPackageIndexUri(RICH_DOCUMENT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///android_asset/webview/rich-document/index.html',
            );
            expect(WebviewAssetUri.getWebViewPackageIndexUri(CODE_EDITOR_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///android_asset/webview/code-editor/index.html',
            );
            expect(WebviewAssetUri.getWebViewPackageDirUri(RICH_DOCUMENT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///android_asset/webview/rich-document/',
            );
            expect(WebviewAssetUri.getWebViewPackageDirUri(CODE_EDITOR_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///android_asset/webview/code-editor/',
            );
            expect(WebviewAssetUri.getWebViewPackageIndexUri(CHAT_TRANSCRIPT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///android_asset/webview/chat-transcript/index.html',
            );
            expect(WebviewAssetUri.getWebViewPackageDirUri(CHAT_TRANSCRIPT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///android_asset/webview/chat-transcript/',
            );
        });

        it('iOS 用 MainBundleDir 拼 WebViewDist file:// URI', () => {
            Object.defineProperty(Platform, 'OS', {
                configurable: true,
                get: () => 'ios',
            });
            expect(WebviewAssetUri.getWebViewPackageIndexUri(RICH_DOCUMENT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///App/NovelMaster.app/WebViewDist/rich-document/index.html',
            );
            expect(WebviewAssetUri.getWebViewPackageIndexUri(CODE_EDITOR_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///App/NovelMaster.app/WebViewDist/code-editor/index.html',
            );
            expect(WebviewAssetUri.getWebViewPackageDirUri(RICH_DOCUMENT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///App/NovelMaster.app/WebViewDist/rich-document/',
            );
            expect(WebviewAssetUri.getWebViewPackageDirUri(CODE_EDITOR_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///App/NovelMaster.app/WebViewDist/code-editor/',
            );
            expect(WebviewAssetUri.getWebViewPackageIndexUri(CHAT_TRANSCRIPT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///App/NovelMaster.app/WebViewDist/chat-transcript/index.html',
            );
            expect(WebviewAssetUri.getWebViewPackageDirUri(CHAT_TRANSCRIPT_WEBVIEW_PACKAGE_ID)).toBe(
                'file:///App/NovelMaster.app/WebViewDist/chat-transcript/',
            );
        });
    });

    describe('WebView props 矩阵', () => {
        beforeEach(() => {
            Object.defineProperty(Platform, 'OS', {
                configurable: true,
                get: () => 'android',
            });
        });

        it('ChatConversationWebView：source.uri + 双端必配 props', () => {
            let root: TestRenderer.ReactTestRenderer;
            act(() => {
                root = TestRenderer.create(
                    <ChatConversationWebView sessionKey="p1:s1" messages={[]} />,
                );
            });
            mounted.push(root!);
            const webView = root!.root.findByType(
                require('react-native-webview').default as React.ComponentType,
            );
            // C′（fix-D）——会话屏冷挂载白窗，source 追加 `#bg=` hash 参数
            // （file:// + query 在部分 WebView 实现被丢，hash 全平台保留）。
            expect(webView.props.source).toEqual({
                uri:
                    'file:///android_asset/webview/chat-transcript/index.html#bg=' +
                    encodeURIComponent('#000'),
            });
            // B 兜底注入（与 C′ 双通道）
            expect(
                String(webView.props.injectedJavaScriptBeforeContentLoaded ?? ''),
            ).toContain(`'--bg'`);
            expect(webView.props.allowFileAccess).toBe(true);
            expect(webView.props.allowFileAccessFromFileURLs).toBe(true);
            expect(webView.props.allowingReadAccessToURL).toBe(
                'file:///android_asset/webview/chat-transcript/',
            );
            expect(webView.props.javaScriptEnabled).toBe(true);
            // 合成包额外两项：sec/D-1 收紧到 file://（包内放行、外跳/拒绝在守卫里），
            // 以及转录滚动归文档所有 → 原生滚动关掉。
            expect(webView.props.originWhitelist).toEqual(['file://']);
            expect(webView.props.scrollEnabled).toBe(false);
        });

        it('RichDocumentWebView：source.uri + 双端必配 props', () => {
            let root: TestRenderer.ReactTestRenderer;
            act(() => {
                root = TestRenderer.create(<RichDocumentWebView html="<p>x</p>" />);
            });
            mounted.push(root!);
            const webView = root!.root.findByType(
                require('react-native-webview').default as React.ComponentType,
            );
            // C′（白闪补篇 #14/T-PF5，fix-D 改 hash 形态）：rich-document 的 URI 追加
            // `#bg=` 参数，供 index.html head 内联 bootstrap 首绘前同步写 --bg。
            expect(webView.props.source).toEqual({
                uri:
                    'file:///android_asset/webview/rich-document/index.html#bg=' +
                    encodeURIComponent('#000'),
            });
            expect(webView.props.allowFileAccess).toBe(true);
            expect(webView.props.allowFileAccessFromFileURLs).toBe(true);
            expect(webView.props.allowingReadAccessToURL).toBe(
                'file:///android_asset/webview/rich-document/',
            );
            expect(webView.props.javaScriptEnabled).toBe(true);
        });

        it('CodeEditorWebView：source.uri + 双端必配 props', () => {
            let root: TestRenderer.ReactTestRenderer;
            act(() => {
                root = TestRenderer.create(
                    <CodeEditorWebView
                        value=""
                        path="/note.ts"
                        onChange={() => undefined}
                    />,
                );
            });
            mounted.push(root!);
            const webView = root!.root.findByType(
                require('react-native-webview').default as React.ComponentType,
            );
            // C′（fix-D）——编辑器背景链 `var(--editor-bg, var(--bg, #fff))`，
            // source 追加 `#bg=` hash 参数；bootstrap 同时预置 --bg 与 --editor-bg。
            expect(webView.props.source).toEqual({
                uri:
                    'file:///android_asset/webview/code-editor/index.html#bg=' +
                    encodeURIComponent('#000'),
            });
            expect(
                String(webView.props.injectedJavaScriptBeforeContentLoaded ?? ''),
            ).toContain(`'--bg'`);
            expect(webView.props.allowFileAccess).toBe(true);
            expect(webView.props.allowFileAccessFromFileURLs).toBe(true);
            expect(webView.props.allowingReadAccessToURL).toBe(
                'file:///android_asset/webview/code-editor/',
            );
            expect(webView.props.javaScriptEnabled).toBe(true);
        });
    });
});
