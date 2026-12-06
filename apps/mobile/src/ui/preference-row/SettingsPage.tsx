/**
 * 设置类页面的整页容器：统一底色、滚动区（左右 12、组间 22、底部留白含安全区）、
 * iOS 键盘避让兜底、顶部图标按钮插槽（「新建」）与底部动作栏插槽。
 *
 * 顶部安全区由栈的 AppHeader 加，这里不加；底部把 insets.bottom 叠在内容留白上。
 * 页面里没有直接出现的输入框（文本输入都在弹窗 / 编辑页里），键盘避让只是兜底：
 * iOS 用 KeyboardAvoidingView padding，Android 靠窗口 adjustResize。
 * 底部动作栏用纯色底 + hairline 顶线，不引渐变库。
 */
import React, {useState, type ReactElement, type ReactNode} from 'react';
import {Platform, ScrollView, StyleSheet, View, type RefreshControlProps} from 'react-native';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    /** 分组卡片（PreferenceGroup），组间距由本容器给。 */
    children: ReactNode;
    /** 根节点 testID；滚动区 `${testID}-scroll`、分组容器 `${testID}-groups`、顶部按钮行 `${testID}-header-action`。 */
    testID: string;
    /**
     * 顶部右侧的图标按钮（「新建」），不传不渲染。用现有 IconButton，不做悬浮按钮：
     * `headerAction={<IconButton line="plus" tone="primary" onPress={…} accessibilityLabel={coreT({key: 'ui.common.new'})} testID="providers-new" />}`
     */
    headerAction?: ReactNode;
    /** 底部动作栏内容（`<SettingsFooter …/>`），不传时内容区自己留出底部滚动余量。 */
    footer?: ReactNode;
    /** 原样交给内部 ScrollView 的 refreshControl（`<RefreshControl …/>`）。 */
    refreshControl?: ReactElement<RefreshControlProps>;
    /** 额外加到滚动区底部的留白（tab 页传底栏高度）。 */
    bottomInset?: number;
    /**
     * 钉在滚动区顶部的悬浮层（如页签卡片）：盖在内容上方、不随内容滚动，内容从它下面开始、
     * 滚动时从它底下穿过（与底部动作栏同一个做法：量高度给滚动区留白）。左右各留 12，与内容同宽。
     */
    topOverlay?: ReactNode;
};

export function SettingsPage({children, testID, headerAction, footer, refreshControl, bottomInset = 0, topOverlay}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    // 动作栏是绝对定位的，不在滚动区的文档流里：量出它的实际高度，滚动区底部留出「高度 + 24」，
    // 最后一组才不会被盖住下半截。
    const [footerHeight, setFooterHeight] = useState(0);
    const [topOverlayHeight, setTopOverlayHeight] = useState(0);
    // 滚动区顶部留白：普通页面 2；有顶部按钮行时不留；有悬浮层时给「悬浮层高度 + 12」，第一组卡片才不被盖住。
    let paddingTop = 2;
    if (headerAction) {
        paddingTop = 0;
    }
    if (topOverlay) {
        paddingTop = topOverlayHeight + 12;
    }

    const scroll = (
        <ScrollView
            testID={`${testID}-scroll`}
            style={styles.fill}
            contentContainerStyle={[styles.content, {paddingBottom: (footer ? footerHeight + 24 : 96 + insets.bottom) + bottomInset, paddingTop}]}
            refreshControl={refreshControl}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'on-drag' : undefined}
            showsVerticalScrollIndicator={false}
        >
            {headerAction ? (
                <View style={styles.headerActionRow} testID={`${testID}-header-action`}>
                    {headerAction}
                </View>
            ) : null}
            <View style={styles.groups} testID={`${testID}-groups`}>
                {children}
            </View>
        </ScrollView>
    );

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]} testID={testID}>
            {Platform.OS === 'ios' ? (
                <KeyboardAvoidingView behavior="padding" style={styles.fill}>
                    {scroll}
                </KeyboardAvoidingView>
            ) : (
                scroll
            )}
            {topOverlay ? (
                <View style={styles.topOverlayWrap} pointerEvents="box-none" testID={`${testID}-top-overlay`} onLayout={event => setTopOverlayHeight(event.nativeEvent.layout.height)}>
                    {topOverlay}
                </View>
            ) : null}
            {footer ? (
                <View style={[styles.footerWrap, {paddingBottom: insets.bottom, borderTopColor: tokens.borderLight}]} pointerEvents="box-none" onLayout={event => setFooterHeight(event.nativeEvent.layout.height)}>
                    {footer}
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    fill: {flex: 1},
    content: {paddingHorizontal: 12},
    groups: {gap: 22},
    headerActionRow: {flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 4, paddingBottom: 2},
    footerWrap: {position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: StyleSheet.hairlineWidth},
    // 顶部悬浮层：贴在滚动区上沿，左右各留 12 与内容同宽；背景透明，内容从它底下穿过。
    topOverlayWrap: {position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 8},
});
