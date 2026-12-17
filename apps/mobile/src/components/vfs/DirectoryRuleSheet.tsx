/**
 * Directory inclusion rule form → `vfsMetaService.update(path, rule)`.
 * 布局：抓手条 + 标题行
 * （副标题带目录名，右上「?」弹解释页）+ 三张分组卡（2/2/1：排序、数量、其余文件）
 * + 底部 取消（灰字不占满）/ 保存（主题色实底胶囊）。
 */
import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Icon} from 'react-native-paper';
import {Path} from '@novel-master/core/common';
import {DEFAULT_WORKPLACE_DIR_RULE, type FillPolicy, type SortField, type SortOrder} from '@novel-master/core/model/workplace';
import type {VfsEntryRule} from '@novel-master/core/model/vfs';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {directoryRuleSheetStyles} from '@/styles/components/vfs/directory-rule-sheet.styles';
import {Tabs} from '@/ui/tabs/Tabs';
import {Stepper} from '@/ui/stepper/Stepper';
import {DirRuleForm} from '@/lib/logic/vfs/dir-rule-form';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/lib/utils/i18n/core';

type Props = {
    visible: boolean;
    /** 规则目录的树内绝对路径。 */
    logicalPath: string;
    initial?: VfsEntryRule;
    /** When true, rule must stay enabled (scope root). */
    rootRuleLocked?: boolean;
    onClose: () => void;
    /** 保存成功返回 true（面板关闭）；失败返回 false（面板保持打开，编辑保留）。 */
    onSave: (rule: VfsEntryRule) => Promise<boolean>;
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
        const rule = initial?.kind === 'directory' ? initial : undefined;
        setSortField(rule?.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField);
        setSortOrder(rule?.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder);
        setHeadCount(rule?.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount);
        setTailCount(rule?.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount);
        setFillPolicy(DirRuleForm.normalizeFillPolicy(rule?.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy));
        setRuleEnabled(rootRuleLocked ? true : rule?.enabled ?? true);
    }, [visible, initial, logicalPath, rootRuleLocked]);

    const handleSave = async () => {
        setSaving(true);
        try {
            const rule: VfsEntryRule = {
                kind: 'directory',
                enabled: rootRuleLocked ? true : ruleEnabled,
                sortField,
                sortOrder,
                headCount: clampCount(headCount),
                tailCount: clampCount(tailCount),
                fillPolicy: DirRuleForm.normalizeFillPolicy(fillPolicy),
            };
            if (await onSave(rule)) {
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
            <View style={directoryRuleSheetStyles.grab} />
            <View style={directoryRuleSheetStyles.header}>
                <View style={directoryRuleSheetStyles.headerText}>
                    <Text style={directoryRuleSheetStyles.title}>{coreT({key: "ui.vfs.menu_directory_rule"})}</Text>
                    <View style={directoryRuleSheetStyles.subtitle}>
                        <Icon source="folder" size={14} color={tokens.textSecondary} />
                        <Text style={directoryRuleSheetStyles.subtitleText} numberOfLines={1}>{dirName}</Text>
                    </View>
                </View>
                <Pressable testID="dir-rule-help" accessibilityRole="button" accessibilityLabel={coreT({key: "ui.vfs.rule_help_aria"})} onPress={() => setHelpVisible(true)} style={directoryRuleSheetStyles.helpBtn}>
                    <View style={directoryRuleSheetStyles.helpCircle}>
                        <Text style={directoryRuleSheetStyles.helpMark}>?</Text>
                    </View>
                </Pressable>
            </View>
            {/* 保存中锁表单：避免在途时改出与落库值不一致的编辑。 */}
            <ScrollView style={directoryRuleSheetStyles.form} showsVerticalScrollIndicator={false} pointerEvents={saving ? 'none' : 'auto'}>
                <View style={directoryRuleSheetStyles.cards}>
                    <View style={directoryRuleSheetStyles.card}>
                        <RuleRow label={coreT({key: "ui.vfs.sort_mode_label"})} first>
                            <Tabs options={SORT_FIELDS} value={sortField} onChange={setSortField} testIDPrefix="dir-rule-sortField" compact />
                        </RuleRow>
                        <RuleRow label={coreT({key: "ui.vfs.sort_dir_label"})}>
                            <Tabs options={SORT_ORDERS} value={sortOrder} onChange={setSortOrder} testIDPrefix="dir-rule-sortOrder" />
                        </RuleRow>
                    </View>
                    <View style={directoryRuleSheetStyles.card}>
                        <RuleRow label={coreT({key: "ui.vfs.head_count_short"})} first>
                            <Stepper value={headCount} onChange={setHeadCount} min={0} max={1000} testID="dir-rule-headCount" accessibilityLabel={coreT({key: "ui.vfs.head_count_short"})} />
                        </RuleRow>
                        <RuleRow label={coreT({key: "ui.vfs.tail_count_short"})}>
                            <Stepper value={tailCount} onChange={setTailCount} min={0} max={1000} testID="dir-rule-tailCount" accessibilityLabel={coreT({key: "ui.vfs.tail_count_short"})} />
                        </RuleRow>
                    </View>
                    <View style={directoryRuleSheetStyles.card}>
                        <RuleRow label={coreT({key: "ui.vfs.rest_fill_short"})} first>
                            <Tabs options={FILL_POLICIES} value={fillPolicy} onChange={setFillPolicy} testIDPrefix="dir-rule-fillPolicy" />
                        </RuleRow>
                    </View>
                </View>
            </ScrollView>
            <View style={directoryRuleSheetStyles.actions}>
                <Pressable testID="dir-rule-cancel" onPress={onClose} style={directoryRuleSheetStyles.cancelBtn}>
                    <Text style={directoryRuleSheetStyles.actionTextMuted}>{coreT({key: "ui.common.cancel"})}</Text>
                </Pressable>
                <Pressable testID="dir-rule-save" onPress={() => handleSave().catch(() => undefined)} disabled={saving} style={directoryRuleSheetStyles.saveBtn}>
                    <Text style={directoryRuleSheetStyles.actionTextOnPrimary}>{saving ? coreT({key: "ui.common.saving"}) : coreT({key: "ui.common.save"})}</Text>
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
                panelStyle={[directoryRuleSheetStyles.sheet, {paddingBottom: Math.max(insets.bottom, 16)}]}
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
                panelStyle={[directoryRuleSheetStyles.sheet, {paddingBottom: Math.max(insets.bottom, 16)}]}
            >
                <View style={directoryRuleSheetStyles.grab} />
                <Text style={directoryRuleSheetStyles.helpTitle}>{coreT({key: "ui.vfs.rule_help_title"})}</Text>
                {/* 解释页不吃 360 的表单高度上限：面板整体最多占屏 92%，滚动区随内容撑开、超出才收，
                    并保留滚动条提示下面还有内容。 */}
                <ScrollView style={directoryRuleSheetStyles.helpScroll} contentContainerStyle={directoryRuleSheetStyles.cards}>
                    {HELP_CARDS.map(card => (
                                <View key={card.title} style={[directoryRuleSheetStyles.card, directoryRuleSheetStyles.helpCard]}>
                                    <View style={directoryRuleSheetStyles.helpCardTop}>
                                        <Icon source={card.icon} size={22} color={tokens.primary} />
                                        <Text style={directoryRuleSheetStyles.helpCardTitle}>{card.title}</Text>
                                    </View>
                                    <Text style={directoryRuleSheetStyles.helpCardBody}>{card.body}</Text>
                                </View>
                    ))}
                </ScrollView>
                <View style={directoryRuleSheetStyles.actions}>
                    <Pressable testID="dir-rule-help-ok" onPress={() => setHelpVisible(false)} style={directoryRuleSheetStyles.saveBtn}>
                        <Text style={directoryRuleSheetStyles.actionTextOnPrimary}>{coreT({key: "ui.common.understood"})}</Text>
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
function RuleRow({label, first = false, children}: {label: string; first?: boolean; children: React.ReactNode}) {
    return (
        <View style={directoryRuleSheetStyles.row}>
            {first ? null : <View style={directoryRuleSheetStyles.rowLine} />}
            <Text style={directoryRuleSheetStyles.rowLabel}>{label}</Text>
            {/* 控件包一层横向容器：Tabs 根节点 alignSelf flex-start，直接放进行里会按「交叉轴起点」钉到行顶，
                与垂直居中的标签错位；包一层后它只在容器里横向靠起始边，容器自己随行居中。 */}
            <View style={directoryRuleSheetStyles.rowControl}>{children}</View>
        </View>
    );
}

