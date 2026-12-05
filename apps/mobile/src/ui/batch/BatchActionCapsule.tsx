/**
 * 批量操作胶囊（风格稿「方案 A」）：悬浮在屏幕底部，与主导航「对话 / 我的」切换
 * 胶囊同一位置、同一外形（几何对齐 MainTabBarMetrics，占用期间主导航整条让位，
 * 见 lib/manager/bottom-capsule-occupancy），内容换成「图标在上、文字在下」的操作项。
 * 依赖选中项的操作在没选中时置灰（disabled 卸掉 onPress，禁用态不能靠调用方自觉）。
 * 带 menu 的操作项点开的是锚定在这颗操作项上的浮层菜单（与行尾菜单同款），不用 onPress。
 */
import React, {useState} from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {IconButton as PaperIconButton, Menu} from 'react-native-paper';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {MainTabBarMetrics} from '@/ui/main-tab-bar-metrics';
import {useTheme} from '@/ui/theme/ThemeContext';

export type BatchCapsuleMenuItem = {
    label: string;
    /** Material 字体图标名。 */
    icon: string;
    onPress: () => void;
    disabled?: boolean;
    /** 点了只展开二级列表、父菜单不收（如「导入」的导入形式）。 */
    keepOpenOnPress?: boolean;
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
                    const press = () => {
                        if (action.menu) {
                            setOpenKey(action.key);
                        } else {
                            action.onPress();
                        }
                    };
                    const button = (
                        <Pressable
                            testID={`${testIDPrefix}-${action.key}`}
                            role="button"
                            accessibilityLabel={action.label}
                            accessibilityState={{disabled}}
                            disabled={disabled}
                            onPress={disabled ? undefined : press}
                            style={action.menu ? styles.anchoredAction : styles.action}
                        >
                            <LineIcon name={action.line} color={color} size={20} />
                            <Text style={[styles.label, {color}]} maxFontSizeMultiplier={1.3}>
                                {action.label}
                            </Text>
                        </Pressable>
                    );
                    if (action.menu == null) {
                        return <React.Fragment key={action.key}>{button}</React.Fragment>;
                    }
                    return (
                        // Menu 会把 anchor 包进自己的一层容器，那层不参与胶囊的等分；外面再包一层等分的槽位，操作项才和别的项一样宽。
                        <View key={action.key} style={styles.actionSlot}>
                            <Menu
                                visible={openKey === action.key}
                                onDismiss={() => setOpenKey(null)}
                                anchor={button}
                                contentStyle={{backgroundColor: tokens.surfaceElevated, borderRadius: tokens.menuCornerRadius}}
                            >
                                {action.menu.map(item => (
                                    <Menu.Item
                                        key={item.label}
                                        dense
                                        // MD2 主题下 Menu.Item 的图标色写死为文字色的淡化，传节点才能取主题色。
                                        leadingIcon={() => <PaperIconButton icon={item.icon} iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                                        disabled={item.disabled}
                                        onPress={() => {
                                            if (!item.keepOpenOnPress) {
                                                setOpenKey(null);
                                            }
                                            item.onPress();
                                        }}
                                        title={item.label}
                                        titleStyle={{color: tokens.text}}
                                    />
                                ))}
                            </Menu>
                        </View>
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
    // 菜单锚点项：它被 Menu 包在一层纵向容器里，不能用 flex 撑宽撑高（纵向里 flex 会把高度压成 0），写死宽高。
    anchoredAction: {
        width: '100%',
        height: ACTION_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
    },
    actionSlot: {flex: 1, alignItems: 'stretch', justifyContent: 'center'},
    label: {fontSize: 12},
    menuIcon: {margin: 0},
});
