/**
 * WebView 本地资产 URI（Android android_asset / iOS MainBundle WebViewDist）。
 * 同步返回；不做磁盘 exists 探测。禁止引入 react-native-fs。
 *
 * ⚠️ 本联合类型是 `scripts/build-webview.mjs` 里 PACKAGES 的**类型镜像**：
 * 增删包必须两处同步（build-webview.mjs 是真源，本文件是消费侧）。
 * 漏改的代价是不对称的——类型侧多一个成员只会放行一个指向永不存在目录的
 * URI（运行时白屏），故 `__tests__/webview-asset-guard.test.ts` 有双向断言
 * 把「六处齐改」钉成断言（chat-webview-unify cr2-C-1）。
 */
import {Platform} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';

export type WebViewAssetPackageId = 'rich-document' | 'code-editor' | 'composer-input' | 'chat-transcript';

export const WebviewAssetUri = {
    /** 解析 iOS 主 Bundle 绝对路径；空/异常时同步 throw。 */
    iosMainBundleDir: (): string => {
        const anyMod = ReactNativeBlobUtil as unknown as {fs?: typeof ReactNativeBlobUtil.fs; default?: {fs?: typeof ReactNativeBlobUtil.fs}};
        const fsModule = anyMod.fs ?? anyMod.default?.fs;
        if (fsModule?.dirs == null) {
            // nm-throw: keep — 与 react-native-blob-util 的边界：`fs.dirs` 是同步访问器，原生模块缺失/未链接时库不提供任何失败位（无 Result/error 通道），只能在 JS 侧以 throw 表达装配失败
            throw new Error('react-native-blob-util.fs.dirs 不可用');
        }
        const dir = fsModule.dirs.MainBundleDir;
        if (typeof dir !== 'string' || dir.trim().length === 0) {
            // nm-throw: keep — 与 react-native-blob-util 的边界：`fs.dirs.MainBundleDir` 的返回值库不做校验（原生模块链接问题时空值），同步访问器无失败位，只能在 JS 侧以 throw 表达
            throw new Error('无法解析 iOS MainBundleDir，WebView 资产 URI 不可用（请确认 react-native-blob-util 已链接）');
        }
        return dir.replace(/\/+$/, '');
    },

    /**
   * 返回包内 `index.html` 的平台 URI（同步；不做文件存在性探测）。
   */
    getWebViewPackageIndexUri: (pkg: WebViewAssetPackageId): string => {
        if (Platform.OS === 'android') {
            return `file:///android_asset/webview/${pkg}/index.html`;
        }
        if (Platform.OS === 'ios') {
            // 镜像 RnFileIo.toFileUri（lib/repository/file-io/impl/rn-file-io.repository.ts:21）——
            // platform 禁引 repository，改一处同步另一处。
            const path = `${WebviewAssetUri.iosMainBundleDir()}/WebViewDist/${pkg}/index.html`;
            return path.startsWith('file://') ? path : `file://${path}`;
        }
        // nm-throw: keep — 本项目约定：WebView 资产布局只覆盖 android（android_asset）与 iOS（MainBundle/WebViewDist）两端，其它 Platform.OS 没有这套布局；同步签名无失败位，组件层同步取 URI，失败只能以 throw 表达
        throw new Error(`WebView 资产 URI 不支持平台: ${Platform.OS}`);
    },

    /**
   * 包目录 `file://` URI，供 iOS `allowingReadAccessToURL`（相对 ./app.js / ./app.css）。
   */
    getWebViewPackageDirUri: (pkg: WebViewAssetPackageId): string => {
        if (Platform.OS === 'android') {
            return `file:///android_asset/webview/${pkg}/`;
        }
        if (Platform.OS === 'ios') {
            // 镜像 RnFileIo.toFileUri（lib/repository/file-io/impl/rn-file-io.repository.ts:21）——
            // platform 禁引 repository，改一处同步另一处。
            const path = `${WebviewAssetUri.iosMainBundleDir()}/WebViewDist/${pkg}/`;
            return path.startsWith('file://') ? path : `file://${path}`;
        }
        // nm-throw: keep — 本项目约定：同上一处——WebView 资产布局只覆盖 android / iOS 两端，其它 Platform.OS 没有这套布局；同步签名无失败位，失败只能以 throw 表达
        throw new Error(`WebView 资产目录 URI 不支持平台: ${Platform.OS}`);
    },
} as const;
