/**
 * Root shell: runtime bootstrap, theme (ThemeProvider → PaperThemeBridge → PaperProvider), and navigation.
 * 启动中的加载屏与失败屏也在这里渲染（ThemeProvider 之下）：这样能经 useTheme 按用户种子色取色；
 * NovelMasterProvider 在 ThemeProvider 外层，自己渲染时拿不到主题 context。
 */
import React from 'react';
// unistyles 配置必须在任何 unistyles 的 StyleSheet.create 之前求值（经 ThemeProvider
// 的 import 链也满足，这里显式副作用 import 把顺序钉死）。
import '@/ui/theme/unistyles';
import {ActivityIndicator, Button, StatusBar, StyleSheet, Text, View} from 'react-native';
import {KeyboardProvider} from 'react-native-keyboard-controller';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {coreT} from '@/lib/utils/i18n/core';
import {NovelMasterProvider, useNovelMaster} from '@/components/app/novel-master-context';
import {ThemeProvider} from './shell/providers/ThemeProvider';
import {PaperThemeBridge} from './shell/providers/PaperThemeBridge';
import {useTheme} from './ui/theme/ThemeContext';
import {ToastHost} from '@/shell/providers/ToastHost';
import {ConfirmHost} from '@/shell/providers/ConfirmHost';
import {VfsTransferHost} from '@/shell/providers/VfsTransferHost';
import {UpdateCheckHost} from '@/components/updates/UpdateCheckHost';
import {RootNavigator} from '@/shell/navigation/RootNavigator';

function AppContent() {
    const {status, error, retry} = useNovelMaster();
    const {tokens, mode} = useTheme();

    if (status === 'loading') {
        return (
            <View style={styles.centered}>
                <ActivityIndicator size="large" />
                <Text style={styles.loadingText}>{coreT({key: 'ui.runtime.loading'})}</Text>
            </View>
        );
    }

    if (status === 'error') {
        return (
            <View style={styles.centered}>
                <Text style={styles.errorTitle}>{coreT({key: 'ui.runtime.boot_failed'})}</Text>
                <Text style={[styles.errorMessage, {color: tokens.textSecondary}]}>{error}</Text>
                <Button title={coreT({key: 'ui.common.retry'})} onPress={retry} />
            </View>
        );
    }

    return (
        <>
            <StatusBar
                barStyle={mode === 'dark' ? 'light-content' : 'dark-content'}
            />
            {/* 确认弹窗宿主与 ToastHost 平级挂：它不依赖 toast 的 context，窗口是独立 RN Modal
                （渲染层级与挂点顺序无关），导航容器之外的调用方（UpdateCheckHost）同样可达。 */}
            <ToastHost>
                <RootNavigator />
                <UpdateCheckHost />
            </ToastHost>
            <ConfirmHost />
            {/* 全局导入导出加载条：与 ToastHost 平级挂载，跨页面显示后台在跑的导入导出。 */}
            <VfsTransferHost />
        </>
    );
}

const styles = StyleSheet.create({
    centered: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
        gap: 12,
    },
    loadingText: {marginTop: 8, fontSize: 16},
    errorTitle: {fontSize: 18, fontWeight: '600'},
    errorMessage: {fontSize: 14, textAlign: 'center'},
});

function App() {
    return (
        <SafeAreaProvider>
            <KeyboardProvider preload={false}>
                <NovelMasterProvider>
                    <ThemeProvider>
                        <PaperThemeBridge>
                            <AppContent />
                        </PaperThemeBridge>
                    </ThemeProvider>
                </NovelMasterProvider>
            </KeyboardProvider>
        </SafeAreaProvider>
    );
}

export default App;
