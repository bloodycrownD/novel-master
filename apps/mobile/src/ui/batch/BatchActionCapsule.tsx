/**
 * 批量操作胶囊（风格稿「方案 A」）：悬浮在屏幕底部，与主导航「对话 / 我的」切换
 * 胶囊同一位置、同一外形（几何对齐 MainTabBarMetrics，占用期间主导航整条让位，
 * 见 lib/manager/bottom-capsule-occupancy），内容换成「图标在上、文字在下」的操作项。
 * 依赖选中项的操作在没选中时置灰（disabled 卸掉 onPress，禁用态不能靠调用方自觉）。
 * 带 menu 的操作项点开的是锚在这颗操作项上、从上方升起的浮窗菜单（PopoverMenu）。
 */
import React, {useState} from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';
import {useTheme} from '@/ui/theme/ThemeContext';

export type BatchCapsuleMenuItem = {
    label: string;
    /** 标签前的单线图标名。 */
    line: LineIconName;
    onPress: () => void;
    disabled?: boolean;
};

export type BatchCapsuleAction = {
    key: string;
    label: string;
    line: LineIconName;
    onPress: () => void;
    /** 删除类操作：图标与文字都取主题 danger 色。 */
    danger?: boolean;
    disabled?: boolean;
    /** 点这颗操作项弹出的浮层菜单；传了就不需要 onPress。 */
    menu?: ReadonlyArray<BatchCapsuleMenuItem>;
};

type Props = {
    actions: ReadonlyArray<BatchCapsuleAction>;
    /** 系统手势条安全区高度（侧边栏弹层内由调用方自定）；胶囊贴底并留出这段。 */
    insetsBottom: number;
    /** 每颗操作项的 testID 是 `${testIDPrefix}-${key}`；外层容器是 `${testIDPrefix}-capsule`。 */
    testIDPrefix: string;
};

export function BatchActionCapsule({actions, insetsBottom, testIDPrefix}: Props) {
    const {tokens} = useTheme();
    // 当前弹着菜单的操作项 key；null = 没有菜单开着。
    const [openKey, setOpenKey] = useState<string | null>(null);
    return (
        <View
            testID={`${testIDPrefix}-capsule`}
            pointerEvents="box-none"
            style={[styles.host, {height: MainTabBarMetrics.barHeight(insetsBottom), paddingBottom: Math.max(MainTabBarMetrics.MIN_BOTTOM_PADDING, insetsBottom)}]}
        >
            <View style={[styles.capsule, {backgroundColor: tokens.tabBarBackground, borderColor: tokens.borderLight}]}>
                {actions.map(action => {
                    const disabled = action.disabled ?? false;
                    let color: string;
                    if (disabled) {
                        color = tokens.textTertiary;
                    } else if (action.danger) {
                        color = tokens.danger;
                    } else {
                        color = tokens.text;
                    }
                    const button = (
                        <Pressable
                            key={action.key}
                            testID={`${testIDPrefix}-${action.key}`}
                            role="button"
                            accessibilityLabel={action.label}
                            accessibilityState={{disabled}}
                            disabled={disabled}
                            onPress={disabled ? undefined : () => {
                                if (action.menu) {
                                    setOpenKey(action.key);
                                } else {
                                    action.onPress();
                                }
                            }}
                            style={styles.action}
                        >
                            <LineIcon name={action.line} color={color} size={20} />
                            <Text style={[styles.label, {color}]} maxFontSizeMultiplier={1.3}>
                                {action.label}
                            </Text>
                        </Pressable>
                    );
                    // 带 menu 的操作项：浮窗菜单锚在这颗操作项上、从上方弹出（anchorStyle 让包壳在胶囊行里撑满一格）。
                    if (action.menu == null) {
                        return button;
                    }
                    return (
                        <PopoverMenu
                            key={action.key}
                            visible={openKey === action.key}
                            onClose={() => setOpenKey(null)}
                            placement="top"
                            anchorStyle={styles.menuAnchor}
                            testID={`${testIDPrefix}-${action.key}-menu`}
                            items={action.menu.map(item => ({
                                label: item.label,
                                line: item.line,
                                disabled: item.disabled,
                                testID: `${testIDPrefix}-${action.key}-item-${item.label}`,
                                onPress: item.onPress,
                            }))}
                        >
                            {button}
                        </PopoverMenu>
                    );
                })}
            </View>
        </View>
    );
}

/** 单颗操作项的高度 = 胶囊本体 48 减上下内衬 4。 */
const ACTION_HEIGHT = 40;

const styles = StyleSheet.create({
    // 与 MainTabBar 的容器同几何：绝对定位贴底、上方留 TOP_PADDING、水平 16（dock 档胶囊的通栏边距）。
    host: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: MainTabBarMetrics.TOP_PADDING,
        paddingHorizontal: 16,
    },
    // 与主导航胶囊同款卡片外观（Tabs dock 档）：白底细边投影、全圆角、内衬 4。操作项竖向撑满，图标加文字在项内居中。
    capsule: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'stretch',
        borderRadius: 24,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 4,
        ...Platform.select({
            android: {elevation: 2},
            ios: {shadowColor: 'black', shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.06, shadowRadius: 12},
        }),
    },
    action: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        height: ACTION_HEIGHT,
        borderRadius: 20,
    },
    // 带 menu 的操作项外层 PopoverMenu 包壳：在胶囊行里与普通操作项等宽。
    menuAnchor: {flex: 1},
    label: {fontSize: 12},
});
