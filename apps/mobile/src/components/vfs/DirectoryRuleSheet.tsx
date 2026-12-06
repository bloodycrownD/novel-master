/**
 * Directory inclusion rule form → {@link WorkplaceService.setDirRule}.
 * 布局：抓手条 + 标题行
 * （副标题带目录名，右上「?」弹解释页）+ 三张分组卡（2/2/1：排序、数量、其余文件）
 * + 底部 取消（灰字不占满）/ 保存（主题色实底胶囊）。
 */
import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Icon} from 'react-native-paper';
import {Path} from '@novel-master/core/common';
import {DEFAULT_WORKPLACE_DIR_RULE, type FillPolicy, type SetDirRuleInput, type SortField, type SortOrder} from '@novel-master/core/workplace';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {Tabs} from '@/ui/tabs/Tabs';
import {Stepper} from '@/ui/stepper/Stepper';
import {DirRuleForm} from '@/ui/vfs-file-manager/dir-rule-form';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';

type Props = {
    visible: boolean;
    /** 规则目录的树内绝对路径（SetDirRuleInput.dirPath 键）。 */
    logicalPath: string;
    initial?: Partial<SetDirRuleInput>;
    /** When true, rule must stay enabled (scope root). */
    rootRuleLocked?: boolean;
    onClose: () => void;
    /** 保存成功返回 true（面板关闭）；失败返回 false（面板保持打开，编辑保留）。 */
    onSave: (input: SetDirRuleInput) => Promise<boolean>;
};

// 排序方式四项走紧凑档分段（compact：字号 13、padding 10），窄屏一行放得下；
// 旧实现弹 PickerListModal 单选，改设计稿后直接分段。
const SORT_FIELDS: {value: SortField; label: string}[] = [
    {value: 'smart', label: coreT({key: "ui.vfs.sort_short_smart"})},
    {value: 'name', label: coreT({key: "ui.vfs.sort_short_name"})},
    {value: 'created', label: coreT({key: "ui.vfs.sort_short_created"})},
    {value: 'updated', label: coreT({key: "ui.vfs.sort_short_updated"})},
];

const SORT_ORDERS: {value: SortOrder; label: string}[] = [
    {value: 'asc', label: coreT({key: "ui.vfs.sort_asc"})},
    {value: 'desc', label: coreT({key: "ui.vfs.sort_desc"})},
];

const FILL_POLICIES: {value: FillPolicy; label: string}[] = [
    {value: 'filename', label: coreT({key: "label.workplace.display.filename"})},
    {value: 'header', label: coreT({key: "ui.vfs.header_field_header"})},
    {value: 'hidden', label: coreT({key: "ui.vfs.header_field_hidden"})},
];

// 解释页（5b）四张卡；图标名都在 material-design-icons glyphmap 里（swap-vertical /
// arrow-collapse-up / card-text-outline / format-list-bulleted）。
const HELP_CARDS: {icon: string; title: string; body: string}[] = [
    {icon: 'swap-vertical', title: coreT({key: "ui.vfs.rule_help_sort_title"}), body: coreT({key: "ui.vfs.rule_help_sort_body"})},
    {icon: 'arrow-collapse-up', title: coreT({key: "ui.vfs.rule_help_head_tail_title"}), body: coreT({key: "ui.vfs.rule_help_head_tail_body"})},
    {icon: 'card-text-outline', title: coreT({key: "ui.vfs.rule_help_rest_title"}), body: coreT({key: "ui.vfs.rule_help_rest_body"})},
    {icon: 'format-list-bulleted', title: coreT({key: "ui.vfs.rule_help_example_title"}), body: coreT({key: "ui.vfs.rule_help_example_body"})},
];

export function DirectoryRuleSheet({visible, logicalPath, initial, rootRuleLocked = false, onClose, onSave}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const [sortField, setSortField] = useState<SortField>(DEFAULT_WORKPLACE_DIR_RULE.sortField);
    const [sortOrder, setSortOrder] = useState<SortOrder>(DEFAULT_WORKPLACE_DIR_RULE.sortOrder);
    const [headCount, setHeadCount] = useState<number>(DEFAULT_WORKPLACE_DIR_RULE.headCount);
    const [tailCount, setTailCount] = useState<number>(DEFAULT_WORKPLACE_DIR_RULE.tailCount);
    const [fillPolicy, setFillPolicy] = useState<FillPolicy>(DEFAULT_WORKPLACE_DIR_RULE.fillPolicy);
    const [ruleEnabled, setRuleEnabled] = useState(false);
    const [saving, setSaving] = useState(false);
    const [helpVisible, setHelpVisible] = useState(false);

    useEffect(() => {
        if (!visible) {
            return;
        }
        setSortField(initial?.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField);
        setSortOrder(initial?.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder);
        setHeadCount(initial?.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount);
        setTailCount(initial?.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount);
        setFillPolicy(DirRuleForm.normalizeFillPolicy(initial?.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy));
        setRuleEnabled(rootRuleLocked ? true : initial?.ruleEnabled ?? false);
    }, [visible, initial, logicalPath, rootRuleLocked]);

    const handleSave = async () => {
        setSaving(true);
        try {
            if (await onSave({
                dirPath: logicalPath,
                sortField,
                sortOrder,
                headCount: clampCount(headCount),
                tailCount: clampCount(tailCount),
                fillPolicy: DirRuleForm.normalizeFillPolicy(fillPolicy),
                ruleEnabled: rootRuleLocked ? true : ruleEnabled,
            })) {
                onClose();
            }
        } finally {
            setSaving(false);
        }
    };

    // 规则启用/关闭由文件管理的快捷开关负责，表单内不再提供开关，仅编辑规则内容；
    // ruleEnabled 沿用打开时的既有状态原样保存。数量无 TextInput，键盘避让不再需要。
    const dirName = rootRuleLocked ? coreT({key: "ui.vfs.target_root"}) : Path.basename(logicalPath);

    const sheetContent = (
        <>
            <View style={[styles.grab, {backgroundColor: tokens.border}]} />
            <View style={styles.header}>
                <View style={styles.headerText}>
                    <Text style={[styles.title, {color: tokens.text}]}>{coreT({key: "ui.vfs.menu_directory_rule"})}</Text>
                    <View style={styles.subtitle}>
                        <Icon source="folder" size={14} color={tokens.textSecondary} />
                        <Text style={[styles.subtitleText, {color: tokens.textSecondary}]} numberOfLines={1}>{dirName}</Text>
                    </View>
                </View>
                <Pressable testID="dir-rule-help" accessibilityRole="button" accessibilityLabel={coreT({key: "ui.vfs.rule_help_aria"})} onPress={() => setHelpVisible(true)} style={styles.helpBtn}>
                    <View style={[styles.helpCircle, {backgroundColor: tokens.surfaceVariant}]}>
                        <Text style={[styles.helpMark, {color: tokens.textSecondary}]}>?</Text>
                    </View>
                </Pressable>
            </View>
            {/* 保存中锁表单：避免在途时改出与落库值不一致的编辑。 */}
            <ScrollView style={styles.form} showsVerticalScrollIndicator={false} pointerEvents={saving ? 'none' : 'auto'}>
                <View style={styles.cards}>
                    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.border}]}>
                        <RuleRow label={coreT({key: "ui.vfs.sort_mode_label"})} first tokens={tokens}>
                            <Tabs options={SORT_FIELDS} value={sortField} onChange={setSortField} testIDPrefix="dir-rule-sortField" compact />
                        </RuleRow>
                        <RuleRow label={coreT({key: "ui.vfs.sort_dir_label"})} tokens={tokens}>
                            <Tabs options={SORT_ORDERS} value={sortOrder} onChange={setSortOrder} testIDPrefix="dir-rule-sortOrder" />
                        </RuleRow>
                    </View>
                    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.border}]}>
                        <RuleRow label={coreT({key: "ui.vfs.head_count_short"})} first tokens={tokens}>
                            <Stepper value={headCount} onChange={setHeadCount} min={0} max={1000} testID="dir-rule-headCount" accessibilityLabel={coreT({key: "ui.vfs.head_count_short"})} />
                        </RuleRow>
                        <RuleRow label={coreT({key: "ui.vfs.tail_count_short"})} tokens={tokens}>
                            <Stepper value={tailCount} onChange={setTailCount} min={0} max={1000} testID="dir-rule-tailCount" accessibilityLabel={coreT({key: "ui.vfs.tail_count_short"})} />
                        </RuleRow>
                    </View>
                    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.border}]}>
                        <RuleRow label={coreT({key: "ui.vfs.rest_fill_short"})} first tokens={tokens}>
                            <Tabs options={FILL_POLICIES} value={fillPolicy} onChange={setFillPolicy} testIDPrefix="dir-rule-fillPolicy" />
                        </RuleRow>
                    </View>
                </View>
            </ScrollView>
            <View style={styles.actions}>
                <Pressable testID="dir-rule-cancel" onPress={onClose} style={styles.cancelBtn}>
                    <Text style={[styles.actionText, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.cancel"})}</Text>
                </Pressable>
                <Pressable testID="dir-rule-save" onPress={() => handleSave().catch(() => undefined)} disabled={saving} style={[styles.saveBtn, {backgroundColor: tokens.primary}]}>
                    <Text style={[styles.actionText, {color: tokens.alwaysWhite}]}>{saving ? coreT({key: "ui.common.saving"}) : coreT({key: "ui.common.save"})}</Text>
                </Pressable>
            </View>
        </>
    );

    return (
        <>
            <ModalShell
                visible={visible}
                onClose={onClose}
                variant="bottom"
                animationType="slide"
                keyboardAvoid={{kind: 'none'}}
                panelStyle={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 16)}]}
            >
                {sheetContent}
            </ModalShell>
            {/* 解释页（5b）：第二层底部面板叠在表单上（RN Modal 叠 Modal，照 PickerListModal 叠法），「知道了」关闭。 */}
            <ModalShell
                visible={visible && helpVisible}
                onClose={() => setHelpVisible(false)}
                variant="bottom"
                animationType="slide"
                keyboardAvoid={{kind: 'none'}}
                panelStyle={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 16)}]}
            >
                <View style={[styles.grab, {backgroundColor: tokens.border}]} />
                <Text style={[styles.helpTitle, {color: tokens.text}]}>{coreT({key: "ui.vfs.rule_help_title"})}</Text>
                {/* 解释页不吃 360 的表单高度上限：面板整体最多占屏 92%，滚动区随内容撑开、超出才收，
                    并保留滚动条提示下面还有内容。 */}
                <ScrollView style={styles.helpScroll} contentContainerStyle={styles.cards}>
                    {HELP_CARDS.map(card => (
                                <View key={card.title} style={[styles.card, styles.helpCard, {backgroundColor: tokens.surface, borderColor: tokens.border}]}>
                                    <View style={styles.helpCardTop}>
                                        <Icon source={card.icon} size={22} color={tokens.primary} />
                                        <Text style={[styles.helpCardTitle, {color: tokens.text}]}>{card.title}</Text>
                                    </View>
                                    <Text style={[styles.helpCardBody, {color: tokens.textSecondary}]}>{card.body}</Text>
                                </View>
                    ))}
                </ScrollView>
                <View style={styles.actions}>
                    <Pressable testID="dir-rule-help-ok" onPress={() => setHelpVisible(false)} style={[styles.saveBtn, {backgroundColor: tokens.primary}]}>
                        <Text style={[styles.actionText, {color: tokens.alwaysWhite}]}>{coreT({key: "ui.common.understood"})}</Text>
                    </Pressable>
                </View>
            </ModalShell>
        </>
    );
}

/** 数量兜底夹取：Stepper 已保证 0–1000 整数，保存前再夹一次（上限 1000 语义不变）。 */
function clampCount(raw: number): number {
    const n = Number.isFinite(raw) ? raw : 0;
    return Math.min(1000, Math.max(0, n));
}

/** 分组卡里的一行：左标签（占满余量）、右控件；非首行顶部一条从标签左缘起的细线。 */
function RuleRow({label, first = false, tokens, children}: {label: string; first?: boolean; tokens: {text: string; border: string}; children: React.ReactNode}) {
    return (
        <View style={styles.row}>
            {first ? null : <View style={[styles.rowLine, {backgroundColor: tokens.border}]} />}
            <Text style={[styles.rowLabel, {color: tokens.text}]}>{label}</Text>
            {/* 控件包一层横向容器：Tabs 根节点 alignSelf flex-start，直接放进行里会按「交叉轴起点」钉到行顶，
                与垂直居中的标签错位；包一层后它只在容器里横向靠起始边，容器自己随行居中。 */}
            <View style={styles.rowControl}>{children}</View>
        </View>
    );
}

const styles = StyleSheet.create({
    sheet: {
        // maxHeight（设计稿 92%）由本样式给；无键盘输入，不再走 adaptive 收缩
        borderTopLeftRadius: 26,
        borderTopRightRadius: 26,
        maxHeight: '92%',
        overflow: 'hidden',
    },
    grab: {width: 36, height: 4, borderRadius: 2, marginTop: 10, alignSelf: 'center'},
    header: {flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, paddingTop: 6, paddingBottom: 8},
    headerText: {flex: 1, minWidth: 0},
    title: {fontSize: 18, fontWeight: '600'},
    subtitle: {flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2},
    subtitleText: {fontSize: 12, flexShrink: 1},
    helpBtn: {width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center'},
    helpCircle: {width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center'},
    helpMark: {fontSize: 14, fontWeight: '700'},
    // maxHeight 收缩契约保留：小屏/大字号下内容向内收缩，底部按钮行不被裁（C-2）
    form: {maxHeight: 360, flexShrink: 1},
    cards: {gap: 10, paddingHorizontal: 16, paddingTop: 4},
    card: {borderWidth: 1, borderRadius: 18},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 60,
        paddingLeft: 18,
        paddingRight: 14,
        gap: 12,
    },
    rowLine: {position: 'absolute', top: 0, left: 18, right: 0, height: StyleSheet.hairlineWidth},
    rowLabel: {flex: 1, fontSize: 15, fontWeight: '500'},
    rowControl: {flexDirection: 'row', alignItems: 'center'},
    helpCard: {padding: 14},
    helpScroll: {flexShrink: 1, paddingBottom: 4},
    helpTitle: {fontSize: 18, fontWeight: '600', paddingHorizontal: 16, marginTop: 8, marginBottom: 8},
    helpCardTop: {flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6},
    helpCardTitle: {fontSize: 15, fontWeight: '600', flex: 1},
    helpCardBody: {fontSize: 12, lineHeight: 18},
    actions: {
        flexDirection: 'row',
        gap: 10,
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
        marginTop: 8,
    },
    cancelBtn: {flexBasis: 96, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center'},
    saveBtn: {flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center'},
    actionText: {fontSize: 15, fontWeight: '600'},
});
