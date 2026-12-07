/**
 * Stack screen layout with {@link AppHeader} and back navigation.
 * 屏根的不透明主题底在样式表里（fix-E 防御，注释见下）。
 */
import React, {type ReactNode} from 'react';
import {View} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import {AppHeader} from '@/components/chrome/AppHeader';
import {stackScreenLayoutStyles as styles} from '@/styles/shell/navigation/StackScreenLayout.styles';
import type {HeaderPageKey} from '@/lib/hooks/common/header-config';

type Props = {
    pageKey: HeaderPageKey;
    children: ReactNode;
};

export function StackScreenLayout({pageKey, children}: Props) {
    const navigation = useNavigation();
    const route = useRoute();

    return (
        /* 屏根不透明底（fix-E 防御）：转场 alpha 混合若剥到屏根，露的也是主题色，
       不再穿透到窗口浅色背景（双保险，与 RootNavigator 的 navHost 外衬同口径）。 */
        <View style={styles.root}>
            <AppHeader
                pageKey={pageKey}
                ownerRouteKey={route.key}
                onBack={() => navigation.goBack()}
            />
            {children}
        </View>
    );
}
