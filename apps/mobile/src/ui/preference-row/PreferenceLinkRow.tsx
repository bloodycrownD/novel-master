/**
 * 跳转行：带行尾箭头的可点行，右侧可带值文字或中性徽标。图标默认主题色，传 tintByName 按名称取色。
 */
import React from 'react';
import {PreferenceRow, type PreferenceRowProps} from './PreferenceRow';

export type PreferenceLinkRowProps = Omit<PreferenceRowProps, 'trailingIcon' | 'valueEmpty' | 'control'> & {onPress: () => void};

export function PreferenceLinkRow({onPress, ...rest}: PreferenceLinkRowProps) {
    return <PreferenceRow {...rest} trailingIcon="chevron" onPress={onPress} />;
}
