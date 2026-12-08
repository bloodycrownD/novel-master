/**
 * 弹窗/底部 sheet 统一骨架（cr-fix-spec comp-rest/C-1）：
 * AppModal + 透明遮罩（按压关闭）+ panel 定位（center 居中卡片 / bottom 贴底
 * sheet / left 左侧抽屉）+ 平台键盘避让分支。
 *
 * 键盘避让策略 keyboardAvoid：
 * - none：无输入的弹窗（菜单、日历、选择列表），两个平台都不避让。
 * - translate：矮面板位移避让。居中弹窗传 fraction 0.5（上移半键盘高度，
 *   露出输入框又不顶到屏幕顶部），贴底矮 sheet 传 1（整体上移键盘高度）。
 * - adaptive：贴底高面板「上移 + maxHeight 收缩」，传 maxHeightRatio；
 *   FormOverlayHost 体系（无 AppModal/KAV 外壳）用 standalone + iosTranslateY。
 *
 * iOS 有输入时走 KeyboardAvoidingView padding 分支；Android 上
 * react-native-keyboard-controller 的 KeyboardAvoidingView behavior={undefined}
 * 等于啥也不干，所以 Android 全靠 hook 的 translateY（挂在本组件的 panel 上）。
 */
import React, {type ReactNode} from 'react';
import {coreT} from '@/lib/infra/i18n/core';
import {Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import Animated from 'react-native-reanimated';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import {AppModal} from './AppModal';
import {modalShellStyles as styles} from '@/styles/ui/dialog/ModalShell.styles';
import {useAndroidModalKeyboardAvoid} from './useAndroidModalKeyboardAvoid';
import {useAdaptiveKeyboardSheetStyle} from './useAdaptiveKeyboardSheetStyle';

type ModalShellVariant = 'center' | 'bottom' | 'left';

type ModalShellKeyboardAvoid =
    | {kind: 'none'}
    | {kind: 'translate'; fraction: 0.5 | 1}
    | {
            kind: 'adaptive';
            maxHeightRatio: number;
            /** iOS 是否也由 hook translateY（默认 false：AppModal 体系 iOS 外层已有 KAV）。 */
            iosTranslateY?: boolean;
        };

type Props = {
    visible: boolean;
    onClose: () => void;
    variant?: ModalShellVariant;
    animationType?: 'none' | 'slide' | 'fade';
    statusBarTranslucent?: boolean;
    keyboardAvoid?: ModalShellKeyboardAvoid;
    /** iOS KAV 的 keyboardVerticalOffset（居中弹窗需要 24 顶开状态栏留白）。 */
    keyboardVerticalOffset?: number;
    /** 遮罩不透明度，默认 0.4；要与主题遮罩档对齐时用 backdropColor 传 token。 */
    backdropOpacity?: number;
    /** 遮罩色（优先于 backdropOpacity）：BottomSheetMenu 这类菜单层传 tokens.scrimMenu。 */
    backdropColor?: string;
    /** 面板样式（圆角 / padding / 宽度 / maxHeight 等）。 */
    panelStyle?: StyleProp<ViewStyle>;
    /** 定位容器样式（如居中弹窗的水平留白）。 */
    containerStyle?: StyleProp<ViewStyle>;
    /**
   * 只渲染遮罩 + 面板骨架（不包 AppModal 与 KAV），供 FormOverlayHost 这类
   * 自管宿主的场景嵌入；调用方自行控制挂载/卸载，visible 此时被忽略。
   */
    standalone?: boolean;
    children: ReactNode;
};

export function ModalShell({
    visible,
    onClose,
    variant = 'bottom',
    animationType = 'slide',
    statusBarTranslucent,
    keyboardAvoid = {kind: 'none'},
    keyboardVerticalOffset = 0,
    backdropOpacity = 0.4,
    backdropColor,
    panelStyle,
    containerStyle,
    standalone = false,
    children,
}: Props) {
    // 两个避让 hook 都无条件调用（hooks 规则），按策略选用其一；
    // 未选用的那份样式不挂到 panel 上，无副作用。
    const translateAvoid = useAndroidModalKeyboardAvoid(keyboardAvoid.kind === 'translate' ? keyboardAvoid.fraction : 0.5);
    const adaptiveAvoid = useAdaptiveKeyboardSheetStyle(keyboardAvoid.kind === 'adaptive' ? keyboardAvoid.maxHeightRatio : 0.75, {
        iosTranslateY: keyboardAvoid.kind === 'adaptive' ? keyboardAvoid.iosTranslateY ?? false : false,
    });
    let avoidStyle: typeof translateAvoid | typeof adaptiveAvoid | undefined;
    switch (keyboardAvoid.kind) {
        case 'translate': {
            avoidStyle = translateAvoid;
            break;
        }
        case 'adaptive': {
            avoidStyle = adaptiveAvoid;
            break;
        }
        default: {
            avoidStyle = undefined;
        }
    }

    // panel 挂 responder 吞掉落在面板空白处的触摸，避免穿透到遮罩误关闭。
    // 只认「目标就是 panel 自己」的触摸：无条件认领会把手指落在面板内 ScrollView 上的慢速拖动
    // 抢走（JS 认领是异步的，快速一甩时原生拦截先到，慢拖则滚不动）。
    const panel = (
        <Animated.View
            style={[styles.panel, avoidStyle, panelStyle]}
            onStartShouldSetResponder={event => event.target === event.currentTarget}
        >
            {children}
        </Animated.View>
    );

    let variantStyle: ViewStyle;
    switch (variant) {
        case 'center': {
            variantStyle = styles.center;
            break;
        }
        case 'left': {
            variantStyle = styles.left;
            break;
        }
        default: {
            variantStyle = styles.bottom;
        }
    }
    const containerStyleList = [variantStyle, containerStyle];

    // left 抽屉：遮罩是 drawer 右侧的正常流 Pressable（不能用 absoluteFill，
    // 否则会垫在 drawer 下面、点 drawer 空白处穿透关闭）。
    const content = (
        <View style={containerStyleList}>
            {variant === 'left' ? null : <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={coreT({key: "ui.common.close"})} accessibilityRole="button" />}
            {panel}
            {variant === 'left' ? <Pressable style={styles.leftBackdrop} onPress={onClose} accessibilityLabel={coreT({key: "ui.common.close"})} accessibilityRole="button" /> : null}
        </View>
    );

    // iOS：有输入且未由 adaptive hook 接管位移时，外层包 KAV padding 分支。
    const useKav = keyboardAvoid.kind !== 'none' && !(keyboardAvoid.kind === 'adaptive' && keyboardAvoid.iosTranslateY);

    const rootStyle = [styles.root, {backgroundColor: backdropColor ?? `rgba(0,0,0,${backdropOpacity})`}];

    if (standalone) {
        return <View style={rootStyle}>{content}</View>;
    }

    return (
        <AppModal visible={visible} transparent animationType={animationType} statusBarTranslucent={statusBarTranslucent} onRequestClose={onClose}>
            {Platform.OS === 'ios' && useKav ? (
                <KeyboardAvoidingView behavior="padding" style={rootStyle} keyboardVerticalOffset={keyboardVerticalOffset}>
                    {content}
                </KeyboardAvoidingView>
            ) : (
                <View style={rootStyle}>{content}</View>
            )}
        </AppModal>
    );
}
