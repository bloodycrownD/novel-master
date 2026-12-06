/**
 * 列表多选模式的统一布局（全应用唯一一份，新列表接入多选只用它，不要自己拼多选态的界面）。
 *
 * 多选态固定两件套（风格稿「方案 A」，参照 Material 的 contextual app bar + 底部 contextual action bar）：
 *   顶部：退出 + 「已选 N 项」+ 全选开关；
 *   底部：操作胶囊（图标在上文字在下，删除为红色，没选中时置灰；操作太多时把次要操作收进「更多」浮层）。
 * 进出多选顶栏始终是同一行（不另起一行），返回键退出多选。
 *
 * 顶部那一行放在哪由宿主选（top），只决定「位置」、不决定「长相」：
 *   'stack-header'  栈内页面：写进 AppHeader 的定制位——系统返回箭头充当退出、标题位显示已选数、动作位是全选。
 *   'self'          自己渲染在内容最上方（抽屉这类没有 AppHeader 的容器）。
 *   (top) => node    宿主把这一行塞进自己的某个槽位（对话页的标签行）。
 *
 * 底部胶囊由本组件绝对定位贴在内容之上。下面有主导航「对话 / 我的」胶囊的页面传 claimBottom（占用方 id），
 * 主导航会让位；非空才占用，失焦 / 关闭时宿主把它算成 null。
 */
import React, {useEffect, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/i18n/core';
import {useBatchBackExit} from '@/lib/hooks/common/useBatchBackExit';
import {useClaimBottomCapsule} from '@/lib/hooks/common/use-bottom-capsule-occupancy';
import type {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useStackOverrideSetter, type HeaderOverride} from '@/components/context/HeaderContext';
import {BatchActionCapsule, type BatchCapsuleAction} from '@/ui/batch/BatchActionCapsule';
import {BatchHeader} from '@/ui/batch/BatchHeader';
import {IconButton} from '@/ui/button/IconButton';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';

type Batch = ReturnType<typeof useBatchSelection>;
/** BatchMode 只读勾选状态的这四样；别处的勾选状态（比如文件列表那份镜像）只要有这四样就能接进来。 */
export type BatchSelectionView = Pick<Batch, 'active' | 'selectedCount' | 'exit' | 'selectRange'>;

export type BatchTopPlacement = 'stack-header' | 'self' | ((top: React.ReactNode) => React.ReactNode);

export type BatchModeProps = {
    selection: BatchSelectionView;
    /** 本列表全部可勾选的 id：全选开关按它判定与切换；列表换了内容就传新的。 */
    allIds: ReadonlyArray<string>;
    /** 多选态底部胶囊里的操作项（按传入顺序排列）。 */
    actions: ReadonlyArray<BatchCapsuleAction>;
    /** 顶栏：退出 / 全选按钮用 `${testIDPrefix}-exit` / `${testIDPrefix}-select-all`，胶囊容器 `${testIDPrefix}-capsule`、操作项 `${testIDPrefix}-<key>`。 */
    testIDPrefix: string;
    top: BatchTopPlacement;
    /** 仅 top='stack-header'：普通态的顶栏内容（标题、「新建」、菜单按钮）；底色由本组件统一成与页面同色。 */
    header?: Pick<HeaderOverride, 'title' | 'action' | 'showMenu' | 'menuIcon' | 'onMenu'>;
    /** 要顶替主导航胶囊时传占用方 id（仅多选态且本页可见时非空）；不传不占用。 */
    claimBottom?: string | null;
    /** 胶囊下方留的系统手势条高度，缺省取安全区；抽屉这类自带留白的容器自己传。 */
    insetsBottom?: number;
    /** 页面内容（top='self' 时必传：顶栏渲染在它上方，胶囊盖在它上面）。 */
    children?: React.ReactNode;
};

/** 多选态下底部胶囊占掉的高度（含手势条留白与末项间距）：列表底部要留出这段，最后一项才不被盖住。 */
export function useBatchModeBottomInset(active: boolean, insetsBottom?: number): number {
    const insets = useSafeAreaInsets();
    return active ? MainTabBarMetrics.bottomClearance(insetsBottom ?? insets.bottom) : 0;
}

export function BatchMode({selection, allIds, actions, testIDPrefix, top, header, claimBottom = null, insetsBottom, children}: BatchModeProps) {
    const insets = useSafeAreaInsets();
    const active = selection.active;
    useBatchBackExit(active, selection.exit);
    // 占用方 id 由宿主算（多选且可见才非空）；本组件只在多选态放胶囊，所以没进多选时一律不占用。
    useClaimBottomCapsule(active ? claimBottom : null);

    // 列表每渲染一次 allIds 都是新数组：按内容算一个稳定的键，勾选状态真正变化时才重算。
    const allKey = allIds.join('\n');
    const allIdsRef = useRef(allIds);
    allIdsRef.current = allIds;
    const allSelected = allIds.length > 0 && selection.selectedCount === allIds.length;
    const selectAll = () => selection.selectRange(allSelected ? [] : allIdsRef.current);

    const shared = {selection, allSelected, selectAll, testIDPrefix};
    const capsule = (
        <BatchActionCapsule
            // 操作项可以自带置灰条件（比如「更多」不依赖选中项、只看忙不忙）；没给的一律按「没选中就置灰」。
            actions={actions.map(action => ({...action, disabled: action.disabled ?? selection.selectedCount === 0}))}
            insetsBottom={insetsBottom ?? insets.bottom}
            testIDPrefix={testIDPrefix}
        />
    );
    if (top === 'stack-header') {
        return (
            <>
                <StackHeaderPatch active={active} count={selection.selectedCount} header={header} allKey={allKey} {...shared} />
                {active ? capsule : null}
            </>
        );
    }
    if (top === 'self') {
        return (
            <View style={styles.fill}>
                {active ? (
                    // BatchHeader 在行内容器里靠 flex:1 撑宽，这里用一行包住它，不让它在纵列里抢高度。
                    <View style={styles.row}>{batchTopRow(shared)}</View>
                ) : null}
                {children}
                {active ? capsule : null}
            </View>
        );
    }
    return active ? (
        <>
            {top(batchTopRow(shared))}
            {capsule}
        </>
    ) : null;
}

/** 普通态把页面给的顶栏内容写进 AppHeader；多选态标题换成已选数、返回箭头退出多选、动作位是全选。只有栈内页面会挂它。 */
// nm-style: keep-local — useStackOverrideSetter 只能在栈内页面这一支调用：hooks 不能按条件调用，拆成组件是唯一办法。
function StackHeaderPatch({active, count, header, allKey, selection, allSelected, selectAll, testIDPrefix}: {active: boolean; count: number; header: BatchModeProps['header']; allKey: string} & BatchTopRowProps) {
    const setStackOverride = useStackOverrideSetter();
    const countLabel = coreT({key: 'ui.common.selected_count', params: {count: String(count)}});

    useEffect(() => {
        if (!active) {
            setStackOverride({...header, blendWithPage: true});
            return () => setStackOverride(undefined);
        }
        setStackOverride({
            blendWithPage: true,
            title: countLabel,
            onBack: selection.exit,
            action: (
                <IconButton
                    icon={allSelected ? 'checkbox-multiple-marked-circle' : 'checkbox-multiple-marked-circle-outline'}
                    tone="primary"
                    onPress={selectAll}
                    accessibilityLabel={allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                    testID={`${testIDPrefix}-select-all`}
                />
            ),
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, active, countLabel, selection.exit, allSelected, selectAll, allKey, testIDPrefix, header?.title, header?.action, header?.showMenu, header?.menuIcon, header?.onMenu]);

    return null;
}

type BatchTopRowProps = {selection: BatchSelectionView; allSelected: boolean; selectAll: () => void; testIDPrefix: string};

/** 顶部那一行：退出 + 已选数 + 全选开关。交给宿主的就是这个元素（已选数、全选状态都在它的 props 上）。 */
function batchTopRow({selection, allSelected, selectAll, testIDPrefix}: BatchTopRowProps) {
    return (
        <BatchHeader
            batching
            selectedCount={selection.selectedCount}
            allSelected={allSelected}
            onExit={selection.exit}
            onSelectAll={selectAll}
            exitTestID={`${testIDPrefix}-exit`}
            countTestID={`${testIDPrefix}-count`}
            selectAllTestID={`${testIDPrefix}-select-all`}
        />
    );
}

const styles = StyleSheet.create({
    fill: {flex: 1},
    row: {flexDirection: 'row'},
});
