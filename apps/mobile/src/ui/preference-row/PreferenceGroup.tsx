/**
 * 偏好分组卡片：可选的小标题 + 组说明小字 + 白底圆角投影卡片，卡片内自己给相邻行画分隔线。
 *
 * children 直接放行，不要用 Fragment 包多个行——那会被当成一个子节点，分隔线数量会错。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {groupCardStyles} from '@/styles/ui/preference-row/group-card.styles';
import {preferenceGroupStyles as styles} from '@/styles/ui/preference-row/PreferenceGroup.styles';

type Props = {
    title?: string;
    /** 标题下的组说明小字（整组共用的提示），空串不渲染。 */
    hint?: string;
    children: React.ReactNode;
    testID?: string;
};

export function PreferenceGroup({title, hint, children, testID}: Props) {
    const items = React.Children.toArray(children);

    return (
        <View style={styles.group} testID={testID}>
            {title ? (
                <Text style={styles.title}>
                    {title}
                </Text>
            ) : null}
            {hint ? (
                <Text style={styles.hint}>
                    {hint}
                </Text>
            ) : null}
            <View style={groupCardStyles.card} testID={testID ? `${testID}-card` : undefined}>
                {items.map((child, index) => (
                    <React.Fragment key={React.isValidElement(child) ? child.key : index}>
                        {index > 0 ? <View style={styles.divider} /> : null}
                        {child}
                    </React.Fragment>
                ))}
            </View>
        </View>
    );
}
