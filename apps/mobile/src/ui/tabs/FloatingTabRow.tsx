/**
 * 页内页签行的统一组件（悬浮页签）：一行 = 左侧 Tabs 卡片页签 + 右侧可选动作位。
 * 宿主把它传给 SettingsPage 的 topOverlay，页签行钉在滚动区上方、列表内容从它底下
 * 滚过（模型管理页 / 技能管理页 / 智能体列表同一套）；多选态宿主传 disabled 整行
 * 置灰页签（动作位不受影响，由动作自己管）。
 */
import React, {type ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';
import {Tabs, type TabOption} from '@/ui/tabs/Tabs';

type Props<T extends string> = {
    readonly options: ReadonlyArray<TabOption<T>>;
    readonly value: T;
    readonly onChange: (value: T) => void;
    /** 右侧动作位（如技能管理页的「?」说明按钮）；不传时行里只有页签。 */
    readonly action?: ReactNode;
    /** 整行页签置灰不可切（多选态占位不消失）。 */
    readonly disabled?: boolean;
    /** 页签项 testID 前缀：透传给 Tabs（`${testIDPrefix}-${value}`）。 */
    readonly testIDPrefix?: string;
    /** 行容器 testID（悬浮层归属断言用）。 */
    readonly testID?: string;
};

export function FloatingTabRow<T extends string>({options, value, onChange, action, disabled = false, testIDPrefix, testID}: Props<T>) {
    return (
        <View style={styles.row} testID={testID}>
            <Tabs options={options} value={value} onChange={onChange} testIDPrefix={testIDPrefix} variant="card" disabled={disabled} />
            {action != null ? <View style={styles.action}>{action}</View> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    // 页签在左、动作位贴右；没有动作位时页签保持左对齐（宽度随内容，不拉伸）。
    row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
    action: {flexShrink: 0},
});
