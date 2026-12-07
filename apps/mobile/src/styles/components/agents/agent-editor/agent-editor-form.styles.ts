/**
 * AgentEditorForm 拆分件的样式表（comp-rest/C-3；exp/unistyles 迁入 src/styles）。
 * 消费方：AgentEditorForm、AgentEditorInvalidCard、DynamicBlocksCard、PersistBlocksCard。
 * 颜色全部取 unistyles 主题 token（ThemeProvider 喂值），原渲染处叠加的内联色已收进来。
 */
import {StyleSheet} from 'react-native-unistyles';

export const styles = StyleSheet.create(theme => ({
    banner: {fontSize: theme.fontLg, fontWeight: '600', color: theme.textSecondary},
    invalidTitle: {fontSize: theme.fontXl, fontWeight: '600', lineHeight: 21, color: theme.text},
    invalidReason: {fontSize: theme.fontMd, lineHeight: 19, color: theme.textSecondary},
    invalidDetail: {fontSize: theme.fontXs, lineHeight: theme.lineHeightXs, color: theme.textTertiary},
    invalidText: {gap: 10},
    invalidActions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spaceXs, marginTop: theme.spaceXs},
    blockList: {gap: theme.spaceMd},
    blockCard: {borderWidth: 1, borderLeftWidth: 3, borderRadius: 10, overflow: 'hidden', gap: 10, backgroundColor: theme.surface, borderColor: theme.border, borderLeftColor: theme.primary},
    blockHeader: {flexDirection: 'row', alignItems: 'center', minHeight: 40, gap: theme.spaceSm, paddingHorizontal: theme.spaceMd},
    blockName: {flex: 1, fontSize: theme.fontXl, fontWeight: '600', color: theme.text},
    blockContent: {paddingHorizontal: theme.spaceMd, paddingBottom: theme.spaceMd},
    emptyHint: {fontSize: theme.fontSm, lineHeight: theme.lineHeightSm, textAlign: 'center', paddingVertical: 10, paddingHorizontal: theme.spaceMd, borderWidth: StyleSheet.hairlineWidth, borderRadius: theme.radiusSm, color: theme.textSecondary, borderColor: theme.borderLight},
}));
