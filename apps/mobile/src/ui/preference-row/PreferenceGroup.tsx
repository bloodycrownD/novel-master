/**
 * 偏好分组卡片：可选的小标题 + 组说明小字 + 白底圆角投影卡片，卡片内自己给相邻行画分隔线。
 *
 * children 直接放行，不要用 Fragment 包多个行——那会被当成一个子节点，分隔线数量会错。
 */
import React from 'react';
import {Platform, StyleSheet, Text, View} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    title?: string;
    /** 标题下的组说明小字（整组共用的提示），空串不渲染。 */
    hint?: string;
    children: React.ReactNode;
    testID?: string;
};

export function PreferenceGroup({title, hint, children, testID}: Props) {
    const {tokens} = useTheme();
    const items = React.Children.toArray(children);

    return (
        <View style={styles.group} testID={testID}>
            {title ? (
                <Text style={[styles.title, {color: tokens.textSecondary}]}>
                    {title}
                </Text>
            ) : null}
            {hint ? (
                <Text style={[styles.hint, {color: tokens.textTertiary}]}>
                    {hint}
                </Text>
            ) : null}
            <View style={[styles.card, {backgroundColor: tokens.surface, shadowColor: tokens.text}]} testID={testID ? `${testID}-card` : undefined}>
                {items.map((child, index) => (
                    <React.Fragment key={React.isValidElement(child) ? child.key : index}>
                        {index > 0 ? <View style={[styles.divider, {backgroundColor: tokens.borderLight}]} /> : null}
                        {child}
                    </React.Fragment>
                ))}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    group: {gap: 10},
    title: {fontSize: 12, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 6},
    hint: {fontSize: 12, lineHeight: 18, paddingHorizontal: 6},
    card: {borderRadius: 18, overflow: 'hidden', ...Platform.select({ios: {shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.08, shadowRadius: 8}, android: {elevation: 2}})},
    divider: {height: StyleSheet.hairlineWidth, marginLeft: 16},
});
