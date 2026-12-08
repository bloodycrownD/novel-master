import React from 'react';
import {Text, View} from 'react-native';
import {apiKeyStatusTagStyles} from '@/styles/components/provider/api-key-status-tag.styles';
import {API_KEY_STATUS_LABELS} from '../../lib/model/providers/ui-labels';

type Props = {
    status: 'set' | 'not set';
};

export function ApiKeyStatusTag({status}: Props) {
    const connected = status === 'set';

    return (
        <View testID="provider-api-key-status" style={apiKeyStatusTagStyles.tag(connected)}>
            <Text style={apiKeyStatusTagStyles.tagText(connected)}>{connected ? API_KEY_STATUS_LABELS.set : API_KEY_STATUS_LABELS.notSet}</Text>
        </View>
    );
}
