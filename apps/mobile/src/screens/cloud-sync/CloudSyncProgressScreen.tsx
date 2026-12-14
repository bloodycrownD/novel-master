/**
 * 云同步 Push/Pull 专用进度页：进入后执行同步，完成后自动返回。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {BackHandler} from 'react-native';
import {type RouteProp, useFocusEffect, useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {RequestAbort} from '@novel-master/core/common';
import {CloudSyncProgressPanel} from '@/components/cloud-sync/CloudSyncProgressPanel';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useNovelMaster} from '@/components/app/novel-master-context';
import {Container} from '@/lib/container';
import type {CloudSyncProgressUiState} from '@/lib/service/service-set.port';
import {AppErrorOps} from '@novel-master/core/common';

type Route = RouteProp<RootStackParamList, 'CloudSyncProgress'>;
type Nav = NativeStackNavigationProp<RootStackParamList, 'CloudSyncProgress'>;

export function CloudSyncProgressScreen() {
    const {showToast} = useToast();
    const {retryAndWait} = useNovelMaster();
    const navigation = useNavigation<Nav>();
    const route = useRoute<Route>();
    // 屏级 override：自动带 ownerRouteKey，转场期间不泄漏到相邻屏 header。
    const setStackOverride = useStackOverrideSetter();

    const {op, forceOverwriteRemote = false} = route.params;
    const title = op === 'pull' ? coreT({key: "ui.cloud_sync.pull_title"}) : coreT({key: "ui.cloud_sync.push_title"});

    const [progress, setProgress] = useState<CloudSyncProgressUiState>(() => Container.get('cloudSync').progressUi.initial(op));
    const [running, setRunning] = useState(true);
    const [cancelling, setCancelling] = useState(false);
    const runningRef = useRef(true);
    const cancelled = progress.event === `${op}_cancelled`;

    // 任务级取消（signal-abort-scope Step 14）：key 与 service 注册的
    // `ABORT_KEY.cloudSync('local')` 同源；阶段级取消在下一个真实边界生效，
    // 点击后先收起按钮避免重复派发，进度终态由 service 的 onProgress 推送。
    const handleCancel = useCallback(() => {
        if (!running || cancelling) {
            return;
        }
        setCancelling(true);
        Container.get('cloudSync').cancel();
    }, [running, cancelling]);

    const handleNeedPullFirst = useCallback(() => {
        // 三按钮：原 Alert 的取消钮自带 onPress（goBack），不是纯取消——
        // 三个选择都要接住；遮罩/返回键关闭按 'cancel' 收场，同样回首页。
        void AppConfirm.confirm({title: coreT({key: "ui.cloud_sync.cloud_newer_title"}), message: coreT({key: "ui.cloud_sync.cloud_newer_msg"}), cancel: {label: coreT({key: "ui.common.cancel"})}, middle: {label: coreT({key: "ui.cloud_sync.pull_first"})}, confirm: {label: coreT({key: "ui.cloud_sync.force_overwrite"}), danger: true}}).then(picked => {
            if (picked === 'cancel') {
                navigation.goBack();
                return;
            }
            if (picked === 'middle') {
                navigation.replace('CloudSyncProgress', {op: 'pull'});
                return;
            }
            if (picked === 'confirm') {
                navigation.replace('CloudSyncProgress', {
                    op: 'push',
                    forceOverwriteRemote: true,
                });
            }
        });
    }, [navigation]);

    const onTitleFocus = useCallback(() => {
        // 取消终态下放开返回键：本页取消后不再自动 goBack（让用户看到终态），
        // 运行中仍隐藏返回键避免中途误退。
        setStackOverride({title, showBack: cancelled});
        return () => setStackOverride(undefined);
    }, [setStackOverride, title, cancelled]);
    useFocusEffect(onTitleFocus);

    const onBackFocus = useCallback(() => {
        const onBack = () => {
            if (runningRef.current) {
                return true;
            }
            return false;
        };
        const subscription = BackHandler.addEventListener('hardwareBackPress', onBack);
        return () => subscription.remove();
    }, []);
    useFocusEffect(onBackFocus);

    useEffect(() => {
        let active = true;
        runningRef.current = true;
        setRunning(true);
        setCancelling(false);
        setProgress(Container.get('cloudSync').progressUi.initial(op));

        const run = async (): Promise<void> => {
            // 已知失败沿 Result.err 回来（错误通道迁移四期），与剩余异常共用同一
            // 套失败收尾（NEED_PULL_FIRST 控制流 + toast），不再解包 throw。
            const handleFailure = (error: unknown): void => {
                if (!active) {
                    return;
                }
                if (RequestAbort.isAbortLikeError(error)) {
                    // 取消是控制流信号，不是失败：进度走取消终态、按钮消失、不弹错误
                    // 提示。service 已通过 onProgress 推过 *_cancelled；这里再兜一次，
                    // 覆盖取消早于首帧进度回调的窗口。留在本页看终态，不自动返回。
                    runningRef.current = false;
                    setRunning(false);
                    setCancelling(false);
                    setProgress(Container.get('cloudSync').progressUi.mapEvent(op, `${op}_cancelled`) ?? Container.get('cloudSync').progressUi.initial(op));
                    return;
                }
                if (op === 'push' && AppErrorOps.is(error, 'CLOUD_SYNC_NEED_PULL_FIRST') && !forceOverwriteRemote) {
                    runningRef.current = false;
                    handleNeedPullFirst();
                    return;
                }
                showToast(ToastMessage.toast(op === 'pull' ? coreT({key: "ui.common.pull_failed"}) : coreT({key: "ui.common.push_failed"}), error), {kind: 'error'});
                runningRef.current = false;
                navigation.goBack();
            };
            try {
                if (op === 'pull') {
                    // retryAndWait：换库后必须等 runtime 重建完成再继续（旧连接已被换库关掉）。
                    // 回调只表达「重建完成」——service 侧的 kkv 等依赖经 deps 懒解析，
                    // 重建完成后自动读到新代，不再需要拿重建产物重绑。
                    const pullOptions = {
                        onProgress: (state: CloudSyncProgressUiState) => {
                            if (active) {
                                setProgress(state);
                            }
                        },
                    };
                    const result = await Container.get('cloudSync').pull(retryAndWait, pullOptions);
                    if (!result.ok) {
                        handleFailure(result.error);
                        return;
                    }
                    if (!active) {
                        return;
                    }
                    if (result.value.alreadyUpToDate) {
                        showToast(coreT({key: "ui.cloud_sync.up_to_date"}));
                    } else {
                        showToast(coreT({key: "ui.cloud_sync.pull_reloading"}));
                    }
                } else {
                    const pushOptions = {
                        forceOverwriteRemote,
                        onProgress: (state: CloudSyncProgressUiState) => {
                            if (active) {
                                setProgress(state);
                            }
                        },
                    };
                    const pushed = await Container.get('cloudSync').push(pushOptions);
                    if (!pushed.ok) {
                        handleFailure(pushed.error);
                        return;
                    }
                    if (!active) {
                        return;
                    }
                    showToast(coreT({key: "ui.cloud_sync.push_done"}), {kind: 'success'});
                }
                runningRef.current = false;
                navigation.goBack();
            } catch (error) {
                handleFailure(error);
            }
        };

        void run();
        return () => {
            active = false;
        };
    }, [op, forceOverwriteRemote, retryAndWait, navigation, showToast, handleNeedPullFirst]);

    return (
        <SettingsPage testID="cloud-sync-progress">
            <CloudSyncProgressPanel title={title} state={progress} />
            {running && !cancelling ? (
                <PreferenceGroup>
                    <PreferenceRow testID="cloud-sync-progress-cancel" accessibilityLabel={settingsTranslator({key: 'settings.long_task.cancel'})} icon="x" title={settingsTranslator({key: 'settings.long_task.cancel'})} onPress={handleCancel} />
                </PreferenceGroup>
            ) : null}
        </SettingsPage>
    );
}
