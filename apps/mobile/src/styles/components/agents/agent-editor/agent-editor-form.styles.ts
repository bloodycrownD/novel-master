/**
 * AgentEditorForm 拆分件的样式表（comp-rest/C-3；exp/unistyles 迁入 src/styles）。
 * 消费方：AgentEditorForm、AgentEditorInvalidCard、DynamicBlocksCard、PersistBlocksCard。
 * 颜色全部取 unistyles 主题 token（ThemeProvider 喂值），原渲染处叠加的内联色已收进来。
 */
import {StyleSheet} from 'react-native-unistyles';

export const styles = StyleSheet.create(theme => ({
    banner: {fontSize: 14, fontWeight: '600', color: theme.textSecondary},
    invalidTitle: {fontSize: 15, fontWeight: '600', lineHeight: 21, color: theme.text},
    invalidReason: {fontSize: 13, lineHeight: 19, color: theme.textSecondary},
    invalidDetail: {fontSize: 11, lineHeight: 16, color: theme.textTertiary},
    invalidText: {gap: 10},
    invalidActions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, marginTop: 4},
    blockList: {gap: 12},
    blockCard: {borderWidth: 1, borderLeftWidth: 3, borderRadius: 10, overflow: 'hidden', gap: 10, backgroundColor: theme.surface, borderColor: theme.border, borderLeftColor: theme.primary},
    blockHeader: {flexDirection: 'row', alignItems: 'center', minHeight: 40, gap: 8, paddingHorizontal: 12},
    blockName: {flex: 1, fontSize: 15, fontWeight: '600', color: theme.text},
    blockContent: {paddingHorizontal: 12, paddingBottom: 12},
    emptyHint: {fontSize: 12, lineHeight: 18, textAlign: 'center', paddingVertical: 10, paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, color: theme.textSecondary, borderColor: theme.borderLight},
}));
