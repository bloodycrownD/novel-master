/**
 * Composer 输入框 WebView 通用宿主（chat 内联 / 宏内联两处复用）。
 *
 * 受控桥模式照 `components/vfs/CodeEditorWebView.tsx`：web 侧自持真源——打字只在
 * web 内 `input` 事件后上报 `change`，宿主收到只上抛 onChangeText、**绝不回写**
 * （v1.5.9 的 IME 防线）；`setText` 仅外部变化（水化 / typeahead 点选 / 清空）时
 * 下发。一切下行以 `ready` 为门控。
 *
 * 高度所有权在 web：`heightChange`（值已按 metrics clamp）驱动宿主容器高度跟随。
 * `metrics.maxHeight = null`（不限高、容器 flex 全高）这条分支**当前无生产消费方**：
 * 它原为 chat 全屏编辑屏而加，全屏现已改走 PromptEditor（智能体配置那套编辑屏），
 * 留着给下次「不限高 composers」用，勿当作无用代码删。
 *
 * metrics 为挂载期静态参数（协议无 setMetrics）。
 */
import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {Linking, StyleSheet, type NativeSyntheticEvent, type StyleProp, type TextInputSelectionChangeEventData, type ViewStyle} from 'react-native';
import WebView, {type WebViewMessageEvent} from 'react-native-webview';
import Animated, {Easing, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import type {ThemeTokens} from '@/ui/theme/tokens';
import {useTheme} from '@/ui/theme/ThemeContext';
import {COMPOSER_INPUT_WEBVIEW_PACKAGE_ID} from '@/lib/logic/webview-host/composer-input/uri';
import {HostThemeMapping} from '@/lib/logic/webview-host/host-theme-from-tokens';
import {WebviewAssetUri} from '@/lib/common/webview-asset-uri';
import {COMPOSER_INPUT_BRIDGE_VERSION, composerInputBridge, type ComposerInputMetrics, type ComposerInputMode, type ComposerInputSelection, type ComposerInputTheme as ComposerInputThemeData, type HostToComposerInputMessage} from '@/lib/hooks/chat/ComposerInputBridge';

/**
 * 高度台阶过渡时长：高度按行粒度跳（22px 一跳），80ms 的出缓动足够把「弹一下」
 * 抹成「长出来」，又尽量贴近文字（打字时每行只跳一次；调高会更柔但盒子追得更慢，
 * 调低趋近硬跳）。
 */
const HEIGHT_TRANSITION_MS = 80;

type ComposerInputWebViewProps = {
    /** 高亮分段来源：chat 链 token / 宏链白名单宏。 */
    readonly mode: ComposerInputMode;
    /** 外部真源文本（只为识别「外部变化」；打字真源在 web 侧）。 */
    readonly value: string;
    readonly onChangeText: (text: string) => void;
    /** web 上报的选区（宿主合成为普通对象，RN 侧壳再包装成事件形状）。 */
    readonly onSelectionChange?: (selection: ComposerInputSelection) => void;
    readonly disabled?: boolean;
    /**
   * 外部受控选区：变化（且非自身回声）时下发 setSelection。
   * null / 缺省 = 不干预（用户点选、IME 移动光标都不受控）。
   */
    readonly selection?: ComposerInputSelection | null;
    readonly metrics: ComposerInputMetrics;
    readonly placeholder?: string;
    /**
   * 主题覆盖（宏壳 props.tokens 通道）；缺省用 useTheme() tokens 组装
   * （`primaryMuted = ${primary}22`，web 不做颜色计算）。
   */
    readonly theme?: ComposerInputThemeData | null;
    readonly testID?: string;
    /** 容器样式；高度由宿主按 metrics 与 heightChange 管理，勿在此覆盖。 */
    readonly style?: StyleProp<ViewStyle>;
};

export type ComposerInputWebViewHandle = {
    /**
   * 命令式整段写入（typeahead 点选 / chips 插入）：写 web + 同步 web 文本基线，
   * 光标随 payload 一次落位；web 侧 suppressChange 包裹，不回抛 change。
   */
    setText: (text: string, selection?: ComposerInputSelection | null) => void;
    /**
   * 外部要求失焦（照 code-editor）。
   * 当前无调用方，留作发送后收键盘等未来需求。
   */
    blur: () => void;
};

// 偏离登记：文件名 ComposerInputWebView 与组件同名，tsx helper namespace 不得撞组件名，
// 按任务提示用主题主体名 ComposerInputTheme（与同名 type 值/类型空间分离共存）；
// toNativeSelectionEvent 语义上属选区事件包装，随文件级 namespace 收容。
export namespace ComposerInputTheme {
    /** 主题组装：全量宿主主题（`hostThemeFromTokens`）取 composer 子集（胶囊 = primary 字 + primaryMuted 底）。 */
    export function fromTokens(tokens: ThemeTokens): ComposerInputThemeData {
        const {background, text, textSecondary, primary, primaryMuted, selection} = HostThemeMapping.fromTokens(tokens);
        return {background, text, textSecondary, primary, primaryMuted, selection};
    }

    /**
   * web 上报的选区 → RN 事件形状（`nativeEvent.selection`，ChatComposer 的 setCursor 链）。
   *
   * `TextInputSelectionChangeEventData` 的 target 等字段为 TextInput 专属，RN 侧两壳
   * 只消费 `nativeEvent.selection`，这里按 main 版口径整体断言类型。
   */
    export function toNativeSelectionEvent(selection: ComposerInputSelection): NativeSyntheticEvent<TextInputSelectionChangeEventData> {
        return {
            nativeEvent: {
                selection: {start: selection.start, end: selection.end},
            },
        } as NativeSyntheticEvent<TextInputSelectionChangeEventData>;
    }

    function finiteOrNull(value: unknown): number | null {
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    function sameSelection(a: ComposerInputSelection | null, b: ComposerInputSelection | null): boolean {
        return a != null && b != null && a.start === b.start && a.end === b.end;
    }
}

export const ComposerInputWebView = forwardRef<ComposerInputWebViewHandle, ComposerInputWebViewProps>(function ComposerInputWebView(props, ref) {
    const {mode, value, onChangeText, onSelectionChange, disabled = false, selection = null, metrics, placeholder = '', theme, testID, style} = props;
    const {tokens} = useTheme();
    const webRef = useRef<WebView>(null);
    const [webReady, setWebReady] = useState(false);
    /** 容器高度目标值：初始按 metrics.minHeight，随 heightChange 跟随（web 侧已 clamp）。 */
    const [currentHeight, setCurrentHeight] = useState(() => metrics.minHeight);
    /**
   * 容器高度动画：高度变化按行粒度离散跳变（22px 一跳），直接换值会像「猛地弹一下」，
   * 且下方转录区跟着同拍位移；这里把每个台阶抹成一段短过渡。
   *
   * 只做「抹平台阶」，不负责跨引擎滞后：文字在 web 内核里同帧就长了，容器高度要等
   * 桥消息回到 RN 才动（1~2 帧），那段时间新行会被盒子底边裁掉——本轮只把台阶做顺，
   * 滞后另说（要再压短需 web 侧上报提前，属 webview 资产改动）。
   */
    const heightAV = useSharedValue(currentHeight);
    const animatedHeightStyle = useAnimatedStyle(() => ({
        height: heightAV.value,
    }));
    /** 首个上报高度不走过渡：挂载时的一次性落位，过渡反而像开场跳一下。 */
    const hasReportedHeightRef = useRef(false);

    /** web 侧文本基线：change 上报或我们下发 setText 时推进；value 差分基准。 */
    const webTextRef = useRef('');
    /** web 侧选区基线：web 上报或我们下发，用于 selection prop 的回声抑制。 */
    const lastSelectionRef = useRef<ComposerInputSelection | null>(null);
    /** 最近一次下发的主题（init 已含，同值不重发 themeUpdate）。 */
    const lastThemeJsonRef = useRef<string | null>(null);
    /** 最近一次下发的禁用态（init 已含，同值不重发 setDisabled）。 */
    const lastDisabledRef = useRef<boolean | null>(null);

    const onChangeTextRef = useRef(onChangeText);
    const onSelectionChangeRef = useRef(onSelectionChange);
    onChangeTextRef.current = onChangeText;
    onSelectionChangeRef.current = onSelectionChange;

    const resolvedTheme = useMemo(() => theme ?? ComposerInputTheme.fromTokens(tokens), [theme, tokens]);

    /** init 是 ready 后一次性快照：取当拍值（此后变化各有专线消息）。 */
    const initSnapshotRef = useRef({
        mode,
        disabled,
        theme: resolvedTheme,
        metrics,
        placeholder,
    });
    initSnapshotRef.current = {
        mode,
        disabled,
        theme: resolvedTheme,
        metrics,
        placeholder,
    };

    const postToWeb = useCallback((message: HostToComposerInputMessage) => {
        webRef.current?.postMessage(composerInputBridge.encodeToClient(message));
    }, []);

    /** 高度落位：目标值进 state（测试/无障碍可见），视觉高度走缓动过渡。 */
    const applyHeight = useCallback(
        (height: number) => {
            setCurrentHeight(height);
            if (!hasReportedHeightRef.current) {
                hasReportedHeightRef.current = true;
                heightAV.value = height;
                return;
            }
            heightAV.value = withTiming(height, {
                duration: HEIGHT_TRANSITION_MS,
                easing: Easing.out(Easing.quad),
            });
        },
        [heightAV],
    );

    const handleMessage = useCallback(
        (event: WebViewMessageEvent) => {
            let message: ReturnType<typeof composerInputBridge.decodeToHost>;
            try {
                message = composerInputBridge.decodeToHost(event.nativeEvent.data);
            } catch {
                // 坏信封（JSON 坏 / v 不符 / type 缺失）静默丢弃，对齐三域先例。
                return;
            }
            if (message.type === 'ready') {
                setWebReady(true);
                return;
            }
            if (message.type === 'change') {
                const text = String(message.payload.text ?? '');
                // 打字真源在 web：只推进基线 + 上抛，绝不回写 setText。
                webTextRef.current = text;
                onChangeTextRef.current(text);
                return;
            }
            if (message.type === 'selectionChange') {
                const next = {
                    start: typeof message.payload.start === 'number' && Number.isFinite(message.payload.start) ? message.payload.start : 0,
                    end: typeof message.payload.end === 'number' && Number.isFinite(message.payload.end) ? message.payload.end : 0,
                };
                lastSelectionRef.current = next;
                onSelectionChangeRef.current?.(next);
                return;
            }
            if (message.type === 'heightChange') {
                const height = typeof message.payload.height === 'number' && Number.isFinite(message.payload.height) ? message.payload.height : null;
                if (height != null) {
                    applyHeight(height);
                }
                return;
            }
            // focus / blur：键盘链路由 keyboard-controller insets 驱动，当前无消费，丢弃。
        },
        [applyHeight],
    );

    // init：ready 后一次（web 一切装配的入口）。
    useEffect(() => {
        if (!webReady) {
            return;
        }
        const snapshot = initSnapshotRef.current;
        lastThemeJsonRef.current = JSON.stringify(snapshot.theme);
        lastDisabledRef.current = snapshot.disabled;
        postToWeb({
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'init',
            payload: {
                mode: snapshot.mode,
                disabled: snapshot.disabled,
                theme: snapshot.theme,
                metrics: snapshot.metrics,
                placeholder: snapshot.placeholder,
            },
        });
    }, [webReady, postToWeb]);

    // themeUpdate：亮暗切换等主题变化（init 已发过的同值不重发）。
    useEffect(() => {
        if (!webReady) {
            return;
        }
        const json = JSON.stringify(resolvedTheme);
        if (lastThemeJsonRef.current === json) {
            return;
        }
        lastThemeJsonRef.current = json;
        postToWeb({
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'themeUpdate',
            payload: {theme: resolvedTheme},
        });
    }, [webReady, resolvedTheme, postToWeb]);

    // setText：仅外部变化（水化 / 清空 / 回填）；与 web 基线相同则短路（web 自持真源）。
    //
    // 下发后**作废选区基线**：web 侧 value 赋值必然把光标推到文末，旧基线（宿主
    // 记录的「web 现在光标在哪」）从此不成立。若壳随后的 setSelection 恰与该旧基线
    // 同值，会被回声抑制吞掉，光标就永久停在文末——违反「按 clamp(旧 cursor, 新长度)
    // 落位」口径。置 null 后下面 setSelection effect（声明序在本条之后，同一 commit
    // 内先作废后放行）必然下发一次。命令式 handle.setText 不作废：它自带 selection，
    // web 落位即期望位，保留基线反而白赚一次回声抑制。
    useEffect(() => {
        if (!webReady) {
            return;
        }
        if (value === webTextRef.current) {
            return;
        }
        webTextRef.current = value;
        lastSelectionRef.current = null;
        postToWeb({
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'setText',
            payload: {text: value},
        });
    }, [webReady, value, postToWeb]);

    // setSelection：外部受控选区变化（web 刚上报的同值 = 自身回声，跳过）。
    useEffect(() => {
        if (!webReady || selection == null) {
            return;
        }
        if (lastSelectionRef.current != null && lastSelectionRef.current.start === selection.start && lastSelectionRef.current.end === selection.end) {
            return;
        }
        const next = {start: selection.start, end: selection.end};
        lastSelectionRef.current = next;
        postToWeb({
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'setSelection',
            payload: next,
        });
    }, [webReady, selection, postToWeb]);

    // setDisabled：运行态切换（chat 链 running / 宏链只读详情）。
    useEffect(() => {
        if (!webReady) {
            return;
        }
        if (lastDisabledRef.current === disabled) {
            return;
        }
        lastDisabledRef.current = disabled;
        postToWeb({
            v: COMPOSER_INPUT_BRIDGE_VERSION,
            type: 'setDisabled',
            payload: {disabled},
        });
    }, [webReady, disabled, postToWeb]);

    const createComposerHandle = () => ({
        setText(text: string, nextSelection?: ComposerInputSelection | null) {
            if (!webReady) {
                // 未就绪不写基线：ready 后 value 差分 effect 会用最新 props 补齐全量写入。
                return;
            }
            webTextRef.current = text;
            if (nextSelection != null) {
                lastSelectionRef.current = {
                    start: nextSelection.start,
                    end: nextSelection.end,
                };
            }
            postToWeb({
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'setText',
                payload:
                    nextSelection == null
                        ? {text}
                        : {
                                text,
                                selectionStart: nextSelection.start,
                                selectionEnd: nextSelection.end,
                            },
            });
        },
        blur() {
            if (!webReady) {
                return;
            }
            postToWeb({
                v: COMPOSER_INPUT_BRIDGE_VERSION,
                type: 'blur',
                payload: {},
            });
        },
    });
    useImperativeHandle(ref, createComposerHandle, [webReady, postToWeb]);

    /**
   * 导航守卫（sec/D-1，照 code-editor）：只放行包目录内的 file:// 加载（初始
   * index.html 与同包相对资源）；http/https 外跳系统浏览器并拒绝页内导航，
   * 其余 scheme 一律拒绝。外部页面无法在 WebView 内落地，其伪造桥消息即无从成立。
   */
    const shouldStartLoadWithRequest = useCallback((req: {url: string}): boolean => {
        if (req.url.startsWith(WebviewAssetUri.getWebViewPackageDirUri(COMPOSER_INPUT_WEBVIEW_PACKAGE_ID))) {
            return true;
        }
        if (/^https?:\/\//i.test(req.url)) {
            // 外跳失败（无浏览器可处理等）静默兜底：绝不回退到 WebView 页内导航。
            void Linking.openURL(req.url).catch(() => undefined);
        }
        return false;
    }, []);

    // 不限高（chat 全屏）：容器 flex 全高，web 侧 css max-height: none。
    const unbounded = metrics.maxHeight == null;

    return (
        <Animated.View style={[unbounded ? styles.fill : animatedHeightStyle, style]} testID={testID}>
            <WebView
                ref={webRef}
                /* 背景透明：底色由 RN 容器给（web 侧 html/body 亦不上色）。 */
                style={styles.webview}
                originWhitelist={['file://']}
                source={{uri: WebviewAssetUri.getWebViewPackageIndexUri(COMPOSER_INPUT_WEBVIEW_PACKAGE_ID)}}
                allowFileAccess
                allowFileAccessFromFileURLs
                allowingReadAccessToURL={WebviewAssetUri.getWebViewPackageDirUri(COMPOSER_INPUT_WEBVIEW_PACKAGE_ID)}
                onShouldStartLoadWithRequest={shouldStartLoadWithRequest}
                onMessage={handleMessage}
                javaScriptEnabled
                domStorageEnabled
                /* web 侧高亮层自持滚动；RN 层关滚动避免嵌套滚动打架。 */
                scrollEnabled={false}
                showsVerticalScrollIndicator={false}
                keyboardDisplayRequiresUserAction={false}
            />
        </Animated.View>
    );
});

const styles = StyleSheet.create({
    fill: {flex: 1, minHeight: 0},
    webview: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'transparent',
    },
});
