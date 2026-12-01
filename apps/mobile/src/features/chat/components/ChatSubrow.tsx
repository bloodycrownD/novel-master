/**
 * 顶栏 subrow 插槽的内容：会话 | 项目工作区 胶囊标签 + 右侧实心「新建会话」按钮。
 * 无项目时新建禁用；批量选择时本行保留、新建禁用（批量栏在列表区域顶部，两者不重叠）。
 * 进入会话后整个内容面切换，本行随宿主不再渲染。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {coreT} from '@/i18n/core';
import {Button} from '@/ui/button/Button';
import {Tabs} from '@/ui/tabs/Tabs';

type Props = {
    value: 'sessions' | 'projects';
    onChange: (value: 'sessions' | 'projects') => void;
    batchActive: boolean;
    /** 无项目时标签切换与新建都不可用。 */
    hasProject: boolean;
    onCreateSession: () => void;
};

/** Tabs 的 testID 按 option value 拼接；spec 的第二个 testID 是 chat-tabs-workspace，内部映射，props 面保持面板分支值。 */
type SubrowTab = 'sessions' | 'workspace';

export function ChatSubrow({value, onChange, batchActive, hasProject, onCreateSession}: Props) {
    const tab: SubrowTab = value === 'projects' ? 'workspace' : 'sessions';
    return (
        <View style={styles.row}>
            <View style={styles.tabs}>
                <Tabs<SubrowTab>
                    options={[
                        {value: 'sessions', label: coreT({key: 'ui.nav.chat'})},
                        {value: 'workspace', label: coreT({key: 'ui.nav.project_workspace_title'})},
                    ]}
                    value={tab}
                    onChange={next => onChange(next === 'workspace' ? 'projects' : 'sessions')}
                    testIDPrefix="chat-tabs"
                />
            </View>
            <Button
                onPress={onCreateSession}
                disabled={!hasProject || batchActive}
                accessibilityLabel={coreT({key: 'ui.project.new_session'})}
                testID="chat-new-session"
                compact
            >
                {coreT({key: 'ui.project.new_session'})}
            </Button>
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 2,
        paddingBottom: 8,
    },
    tabs: {flex: 1},
});
