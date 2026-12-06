/**
 * 服务商 API Key 连接状态徽标。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {API_KEY_STATUS_LABELS} from '../../lib/logic/provider/ui-labels';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    status: 'set' | 'not set';
};

export function ApiKeyStatusTag({status}: Props) {
    const {tokens} = useTheme();
    const connected = status === 'set';

    return (
        <View testID="provider-api-key-status" style={[styles.tag, {backgroundColor: Scheme.withAlpha(connected ? tokens.success : tokens.textSecondary, 0.1)}]}>
            <Text style={[styles.tagText, {color: connected ? tokens.success : tokens.text}]}>{connected ? API_KEY_STATUS_LABELS.set : API_KEY_STATUS_LABELS.notSet}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    tag: {
        flexShrink: 0,
        alignSelf: 'center',
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
    },
    tagText: {
        fontSize: 12,
        fontWeight: '600',
    },
});
