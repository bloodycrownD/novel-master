/**
 * 服务商「请求头」列表页：KeyValueListScreen 的请求头形态（值永远是文本，整表写 headers）。
 */
import React, {useEffect} from 'react';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import {KeyValueListScreen, HEADERS_TEXT_CODEC} from '@/components/provider/KeyValueListScreen';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/infra/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type HeadersRoute = RouteProp<RootStackParamList, 'ProviderHeaders'>;

export function ProviderHeadersScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<HeadersRoute>();
    const providerId = route.params?.providerId;

    useEffect(() => {
        if (!providerId) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.error'}), coreT({key: 'ui.provider.provider_id_missing'})), {kind: 'error'});
            navigation.goBack();
        }
    }, [providerId, navigation, showToast]);

    if (!providerId) {
        return null;
    }
    return (
        <KeyValueListScreen
            providerId={providerId}
            title={coreT({key: 'ui.provider.headers_label'})}
            readEntries={provider => provider.headers}
            toPatch={next => ({headers: next as Record<string, string>})}
            codec={HEADERS_TEXT_CODEC}
            testIDPrefix="provider-headers"
        />
    );
}
