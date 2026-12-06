/**
 * Root navigation: bottom tabs (Chat, Profile) + native stack.
 */
import React, {useMemo} from 'react';
import {NavigationContainer} from '@react-navigation/native';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {StyleSheet, View} from 'react-native';
import {MainTabBar} from '@/shell/navigation/MainTabBar';
import {navigationContainerRef} from '@/lib/manager/navigation-container-ref';
import {HeaderProvider} from '@/components/context/HeaderContext';
import {StackScreenLayout} from './StackScreenLayout';
import type {MainTabParamList, RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {PaperTheme} from '@/ui/theme/paper-theme';
import {coreT} from '@/i18n/core';
import {ChatTabScreen} from '@/screens/chat/ChatTabScreen';
import {ProfileTabScreen} from '@/screens/profile/ProfileTabScreen';
import {AgentsSettingsScreen} from '@/screens/agents/AgentsSettingsScreen';
import {AgentEditorScreen} from '@/screens/agents/AgentEditorScreen';
import {RealPromptScreen} from '@/screens/chat/RealPromptScreen';
import {PromptTurnDetailScreen} from '@/screens/chat/PromptTurnDetailScreen';
import {ProvidersScreen} from '@/screens/providers/ProvidersScreen';
import {ProviderCreateScreen} from '@/screens/providers/ProviderCreateScreen';
import {ProviderDetailScreen} from '@/screens/providers/ProviderDetailScreen';
import {ModelSamplingScreen} from '@/screens/models/ModelSamplingScreen';
import {ProviderHeadersScreen} from '@/screens/providers/ProviderHeadersScreen';
import {ProviderBodyParamsScreen} from '@/screens/providers/ProviderBodyParamsScreen';
import {ProviderFetchModelsScreen} from '@/screens/providers/ProviderFetchModelsScreen';

import {CloudSyncConfigScreen} from '@/screens/cloud-sync/CloudSyncConfigScreen';
import {CloudSyncStorageScreen} from '@/screens/cloud-sync/CloudSyncStorageScreen';
import {SearchEnginesScreen} from '@/screens/search/SearchEnginesScreen';
import {SearchEngineDetailScreen} from '@/screens/search/SearchEngineDetailScreen';
import {McpServersScreen} from '@/screens/mcp/McpServersScreen';
import {McpServerDetailScreen} from '@/screens/mcp/McpServerDetailScreen';
import {StorageConfigScreen} from '@/screens/storage/StorageConfigScreen';
import {CloudSyncProgressScreen} from '@/screens/cloud-sync/CloudSyncProgressScreen';
import {ChatConfigScreen} from '@/screens/chat/ChatConfigScreen';
import {ThemePickerScreen} from '@/screens/appearance/ThemePickerScreen';
import {GlobalTemplateScreen} from '@/screens/files/GlobalTemplateScreen';
import {SmartSortRulesScreen} from '@/screens/smart-sort/SmartSortRulesScreen';
import {SmartSortRuleEditorScreen} from '@/screens/smart-sort/SmartSortRuleEditorScreen';
import {FileEditorScreen} from '@/screens/files/FileEditorScreen';
import {FileHistoryScreen} from '@/screens/files/FileHistoryScreen';
import {SessionDetailScreen} from '@/screens/chat/SessionDetailScreen';
import {SubagentSessionScreen} from '@/screens/chat/SubagentSessionScreen';
import {SkillPanelScreen} from '@/screens/skills/SkillPanelScreen';
import {SkillsSettingsScreen} from '@/screens/skills/SkillsSettingsScreen';
import {SkillDetailScreen} from '@/screens/skills/SkillDetailScreen';
import {SkillFormScreen} from '@/screens/skills/SkillFormScreen';
import {VfsMoveTargetScreen} from '@/screens/files/VfsMoveTargetScreen';
import {PromptEditorScreen} from '@/screens/chat/PromptEditorScreen';

import {TokenUsageStatsScreen} from '@/screens/usage-stats/TokenUsageStatsScreen';
import {AboutScreen} from '@/screens/about/AboutScreen';

const Tab = createBottomTabNavigator<MainTabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function MainTabs() {
    return (
        <Tab.Navigator
            initialRouteName="Chat"
            /* 切 tab 白屏防线（2026-10-01）：默认在 Android 上 detach 非活跃页
         （react-native-screens 把非活跃 tab 的 view 从窗口移除），聊天页的
         WebView 画面层随之销毁，切回来那拍就是白屏一闪。关掉 detach 后非活跃
         页由容器本来的 absoluteFill + zIndex 压底 + pointerEvents 隔离（web
         端即此方案），WebView 常驻可见树，切 tab 零重建。 */
            detachInactiveScreens={false}
            // bottom-tabs v7 的 tabBar 是渲染函数（直接调用），不是组件类型——直接传组件会报 Invalid hook call。
            tabBar={props => <MainTabBar {...props} />}
            // 底栏是悬浮胶囊：高度报 0，页面内容才不会被它顶出来一段、能铺到屏幕底边。
            screenOptions={{headerShown: false, tabBarStyle: {height: 0}}}
        >
            <Tab.Screen
                name="Chat"
                component={ChatTabScreen}
                options={{
                    tabBarLabel: coreT({key: "ui.nav.tab_chat"}),
                }}
            />
            <Tab.Screen
                name="Profile"
                component={ProfileTabScreen}
                options={{
                    tabBarLabel: coreT({key: "ui.nav.tab_profile"}),
                }}
            />
        </Tab.Navigator>
    );
}

function withStackLayout(pageKey: keyof RootStackParamList, Screen: React.ComponentType) {
    return function Wrapped() {
        return (
            <StackScreenLayout pageKey={pageKey}>
                <Screen />
            </StackScreenLayout>
        );
    };
}

/** 模块级稳定引用：避免 RootNavigator 重渲染时 inline withStackLayout 导致 Stack 屏幕反复卸载/挂载。 */
const AgentsSettingsStackScreen = withStackLayout('AgentsSettings', AgentsSettingsScreen);
const AgentEditorStackScreen = withStackLayout('AgentEditor', AgentEditorScreen);
const RealPromptStackScreen = withStackLayout('RealPrompt', RealPromptScreen);
const PromptTurnDetailStackScreen = withStackLayout('PromptTurnDetail', PromptTurnDetailScreen);
const ProvidersStackScreen = withStackLayout('Providers', ProvidersScreen);
const ProviderCreateStackScreen = withStackLayout('ProviderCreate', ProviderCreateScreen);
const ProviderDetailStackScreen = withStackLayout('ProviderDetail', ProviderDetailScreen);
const ModelSamplingStackScreen = withStackLayout('ModelSampling', ModelSamplingScreen);
const ProviderHeadersStackScreen = withStackLayout('ProviderHeaders', ProviderHeadersScreen);
const ProviderBodyParamsStackScreen = withStackLayout('ProviderBodyParams', ProviderBodyParamsScreen);
const ProviderFetchModelsStackScreen = withStackLayout('ProviderFetchModels', ProviderFetchModelsScreen);

const StorageConfigStackScreen = withStackLayout('StorageConfig', StorageConfigScreen);
const CloudSyncProgressStackScreen = withStackLayout('CloudSyncProgress', CloudSyncProgressScreen);
const ChatConfigStackScreen = withStackLayout('ChatConfig', ChatConfigScreen);
const ThemePickerStackScreen = withStackLayout('ThemePicker', ThemePickerScreen);
const CloudSyncConfigStackScreen = withStackLayout('CloudSyncConfig', CloudSyncConfigScreen);
const CloudSyncStorageStackScreen = withStackLayout('CloudSyncStorage', CloudSyncStorageScreen);
const SearchEnginesStackScreen = withStackLayout('SearchEngines', SearchEnginesScreen);
const SearchEngineDetailStackScreen = withStackLayout('SearchEngineDetail', SearchEngineDetailScreen);
const McpServersStackScreen = withStackLayout('McpServers', McpServersScreen);
const McpServerDetailStackScreen = withStackLayout('McpServerDetail', McpServerDetailScreen);
const GlobalTemplateStackScreen = withStackLayout('GlobalTemplate', GlobalTemplateScreen);
const SmartSortRulesStackScreen = withStackLayout('SmartSortRules', SmartSortRulesScreen);
const SmartSortRuleEditorStackScreen = withStackLayout('SmartSortRuleEditor', SmartSortRuleEditorScreen);
const FileEditorStackScreen = withStackLayout('FileEditor', FileEditorScreen);
const FileHistoryStackScreen = withStackLayout('FileHistory', FileHistoryScreen);
const SessionDetailStackScreen = withStackLayout('SessionDetail', SessionDetailScreen);
const SubagentSessionStackScreen = withStackLayout('SubagentSessionView', SubagentSessionScreen);
const SkillPanelStackScreen = withStackLayout('SkillPanel', SkillPanelScreen);
const SkillsSettingsStackScreen = withStackLayout('SkillsSettings', SkillsSettingsScreen);
const SkillDetailStackScreen = withStackLayout('SkillDetail', SkillDetailScreen);
const SkillFormStackScreen = withStackLayout('SkillForm', SkillFormScreen);
const VfsMoveTargetStackScreen = withStackLayout('VfsMoveTarget', VfsMoveTargetScreen);
const PromptEditorStackScreen = withStackLayout('PromptEditor', PromptEditorScreen);
const TokenUsageStatsStackScreen = withStackLayout('TokenUsageStats', TokenUsageStatsScreen);
const AboutStackScreen = withStackLayout('About', AboutScreen);

export function RootNavigator() {
    const {tokens, mode, scheme} = useTheme();
    // 导航主题与 paper 主题同源：由同一份 Material 配色生成，深色必须取深色基底那一套。
    const navigationThemes = useMemo(() => PaperTheme.buildNavigation(scheme), [scheme]);
    const navigationTheme = mode === 'dark' ? navigationThemes.DarkTheme : navigationThemes.LightTheme;

    return (
        /* 转场白闪（fix-E 主修）：native-stack 转场对新屏做 alpha 过渡，混合底层
       是 ScreenStack 容器——它只有 flex:1（透明），往下透过 RN 根直到窗口
       DayNight 背景（系统浅色=白）；深色屏对白底 alpha 混合 = 均匀灰白帧
       （2026-10-18 三轮取证：进预览 3-4 帧全屏均匀抬亮）。react-native-screens
       4.25 在 Android 上把 ScreenStack 的 style.backgroundColor 等价于
       nativeContainerBackgroundColor（ScreenStackViewManager.kt:85-87），但
       @react-navigation 未透传该 style，故在 NavigationContainer 外衬一层
       主题色 View 作稳定混合底。只包 NavigationContainer（HeaderProvider 在其
       内、不动）；导航外的透明层不受影响。 */
        <View style={[styles.navHost, {backgroundColor: tokens.background}]}>
            {/* 通知点按等 React 外路径经 navigationContainerRef 编程式导航 */}
            <NavigationContainer ref={navigationContainerRef} theme={navigationTheme}>
                <HeaderProvider>
                    <Stack.Navigator
                        screenOptions={{
                            headerShown: false,
                            contentStyle: {backgroundColor: tokens.background},
                        }}
                    >
                        <Stack.Screen name="MainTabs" component={MainTabs} />
                        <Stack.Screen name="AgentsSettings" component={AgentsSettingsStackScreen} />
                        <Stack.Screen name="AgentEditor" component={AgentEditorStackScreen} />
                        <Stack.Screen name="RealPrompt" component={RealPromptStackScreen} options={{animation: 'none'}} />
                        <Stack.Screen name="PromptTurnDetail" component={PromptTurnDetailStackScreen} />
                        <Stack.Screen name="Providers" component={ProvidersStackScreen} />
                        <Stack.Screen name="ProviderCreate" component={ProviderCreateStackScreen} />
                        <Stack.Screen name="ProviderDetail" component={ProviderDetailStackScreen} />
                        <Stack.Screen name="ModelSampling" component={ModelSamplingStackScreen} />
                        <Stack.Screen name="ProviderHeaders" component={ProviderHeadersStackScreen} />
                        <Stack.Screen name="ProviderBodyParams" component={ProviderBodyParamsStackScreen} />
                        <Stack.Screen name="ProviderFetchModels" component={ProviderFetchModelsStackScreen} />

                        <Stack.Screen name="StorageConfig" component={StorageConfigStackScreen} />
                        <Stack.Screen name="CloudSyncProgress" component={CloudSyncProgressStackScreen} options={{gestureEnabled: false}} />
                        <Stack.Screen name="ChatConfig" component={ChatConfigStackScreen} />
                        <Stack.Screen name="ThemePicker" component={ThemePickerStackScreen} />
                        <Stack.Screen name="CloudSyncConfig" component={CloudSyncConfigStackScreen} />
                        <Stack.Screen name="CloudSyncStorage" component={CloudSyncStorageStackScreen} />
                        <Stack.Screen name="SearchEngines" component={SearchEnginesStackScreen} />
                        <Stack.Screen name="SearchEngineDetail" component={SearchEngineDetailStackScreen} />
                        <Stack.Screen name="McpServers" component={McpServersStackScreen} />
                        <Stack.Screen name="McpServerDetail" component={McpServerDetailStackScreen} />
                        <Stack.Screen name="GlobalTemplate" component={GlobalTemplateStackScreen} />
                        <Stack.Screen name="SmartSortRules" component={SmartSortRulesStackScreen} />
                        <Stack.Screen name="SmartSortRuleEditor" component={SmartSortRuleEditorStackScreen} />
                        <Stack.Screen name="FileEditor" component={FileEditorStackScreen} />
                        <Stack.Screen name="FileHistory" component={FileHistoryStackScreen} />
                        <Stack.Screen name="SessionDetail" component={SessionDetailStackScreen} />
                        <Stack.Screen name="SubagentSessionView" component={SubagentSessionStackScreen} />
                        <Stack.Screen name="SkillPanel" component={SkillPanelStackScreen} />
                        <Stack.Screen name="PromptEditor" component={PromptEditorStackScreen} />
                        <Stack.Screen name="SkillsSettings" component={SkillsSettingsStackScreen} />
                        <Stack.Screen name="SkillDetail" component={SkillDetailStackScreen} />
                        <Stack.Screen name="SkillForm" component={SkillFormStackScreen} />
                        <Stack.Screen name="VfsMoveTarget" component={VfsMoveTargetStackScreen} />
                        <Stack.Screen name="TokenUsageStats" component={TokenUsageStatsStackScreen} />
                        <Stack.Screen name="About" component={AboutStackScreen} />
                    </Stack.Navigator>
                </HeaderProvider>
            </NavigationContainer>
        </View>
    );
}

const styles = StyleSheet.create({
    navHost: {flex: 1},
});
