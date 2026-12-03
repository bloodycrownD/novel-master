/**
 * AgentEditorForm 拆分件的样式表（comp-rest/C-3）。
 */
import {StyleSheet} from 'react-native';

export const styles = StyleSheet.create({
    banner: {fontSize: 14, fontWeight: '600'},
    invalidTitle: {fontSize: 15, fontWeight: '600', lineHeight: 21},
    invalidReason: {fontSize: 13, lineHeight: 19},
    invalidDetail: {fontSize: 11, lineHeight: 16},
    invalidText: {gap: 10},
    invalidActions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, marginTop: 4},
    hint: {fontSize: 13, lineHeight: 18},
    blockList: {gap: 12},
    blockCard: {borderWidth: 1, borderLeftWidth: 3, borderRadius: 10, overflow: 'hidden', gap: 10},
    blockHeader: {flexDirection: 'row', alignItems: 'center', minHeight: 40, gap: 8, paddingHorizontal: 12},
    blockName: {flex: 1, fontSize: 15, fontWeight: '600'},
    blockContent: {paddingHorizontal: 12, paddingBottom: 12},
    emptyHint: {fontSize: 12, lineHeight: 18, textAlign: 'center', paddingVertical: 10, paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8},
});
