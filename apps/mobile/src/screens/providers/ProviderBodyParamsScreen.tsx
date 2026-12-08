/**
 * 服务商「自定义参数」列表页：KeyValueListScreen 的自定义参数形态（值按规则判型，整表写 bodyParams）。
 */
import React, {useEffect} from 'react';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import {KeyValueListScreen, BODY_PARAMS_CODEC} from '@/components/provider/KeyValueListScreen';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/infra/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type BodyParamsRoute = RouteProp<RootStackParamList, 'ProviderBodyParams'>;

export function ProviderBodyParamsScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<BodyParamsRoute>();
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
            title={coreT({key: 'ui.provider.custom_params_label'})}
            readEntries={provider => provider.bodyParams ?? {}}
            toPatch={next => ({bodyParams: next})}
            codec={BODY_PARAMS_CODEC}
            testIDPrefix="provider-body-params"
        />
    );
}
