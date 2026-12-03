/**
 * 全局文件浏览器（profile 入口）：只读物理树视图。
 * 数据源为跨域拼接的 physicalVfs（根 `/`），不提供任何写操作。
 */
import React, {forwardRef, useCallback, useImperativeHandle, useRef} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {VfsFileManager} from '../../ui/vfs-file-manager/VfsFileManager';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useRuntime} from '../../hooks/useRuntime';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import type {RootStackParamList} from '../../navigation/types';
import {coreT} from '../../i18n/core';
import {useTheme} from '../../theme/ThemeProvider';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type GlobalVfsBrowserProps = {
    readonly onOpenFile: (path: string) => void;
    readonly onDirectoryChange: () => void;
};

/** 只读全局文件浏览器的内层组件：hook 状态挂这里，屏本体只管布局与返回接线。 */
const GlobalVfsBrowser = forwardRef<VfsFileManagerHandle, GlobalVfsBrowserProps>(function GlobalVfsBrowser(props, ref) {
    const runtime = useRuntime();
    const fm = useVfsFileManager({
        // 只读模式下 scope 不参与任何写调用，仅满足形状。
        scope: {kind: 'global'},
        vfs: runtime.physicalVfs(),
        rootPath: '/',
        readOnly: true,
        onOpenFile: props.onOpenFile,
        onDirectoryChange: props.onDirectoryChange,
    });
    useImperativeHandle(ref, () => fm.handle, [fm.handle]);
    return <VfsFileManager fm={fm} />;
});

export function GlobalTemplateScreen() {
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const fileRef = useRef<VfsFileManagerHandle>(null);
    // 返回上翻三件套（header 覆盖/硬件返回/侧滑手势）见 hook 内注释。
    const {syncGestureEnabled} = useVfsBackNavigation(fileRef, navigation);

    const openFile = useCallback(
        (path: string) => {
            navigation.navigate('FileEditor', {
                path,
                scopeKind: 'physical',
            });
        },
        [navigation],
    );

    return (
        <View style={{flex: 1, backgroundColor: tokens.background}}>
            <View style={styles.bannerWrap}>
                <SettingsCard testID="global-template-hint">
                    <Text style={[styles.hint, {color: tokens.textSecondary}]}>{coreT({key: "ui.vfs.global_template_hint"})}</Text>
                </SettingsCard>
            </View>
            <GlobalVfsBrowser
                ref={fileRef}
                // 目录变化时同步侧滑手势开关：根目录开（侧滑退出），子目录关（防误退）。
                onDirectoryChange={syncGestureEnabled}
                onOpenFile={openFile}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    bannerWrap: {
        marginHorizontal: 5,
        marginTop: 8,
        marginBottom: 4,
    },
    hint: {fontSize: 13, lineHeight: 18},
});
