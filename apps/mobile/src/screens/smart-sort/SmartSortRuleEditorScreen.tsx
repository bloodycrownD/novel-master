/**
 * Create/edit smart sort rule (spec smart-filename-sort Step 13,
 * fix-preview-redesign-redesign 重构)。
 * 正则输入支持 /pattern/flags 字面量风格（core PatternInput.parse 单源）：
 * 正则行点开是单行输入框，输入文本进 draft.patternInput，解析结果同步进
 * draft.pattern/flags，测试/保存均消费解析值；输入框的校验与保存、测试同一口径
 * （core SmartSortRuleCompiler.validateDraft）。描述走全屏编辑页。
 * 测试预览为正则匹配测试（fix ②：替代旧排序测试）：输入一段文本，
 * 点「测试」按钮手动触发（非实时联动），下方 monospace 区高亮渲染
 * 原文（匹配段 primary 变色，按 matches.index 切分——core 单源
 * SmartSortHighlight.splitSegments，fix-desc-and-highlight）
 * + 每处匹配的提取元组小字（D13：tuple 文案，null 显「无序号」）
 * + 底部匹配计数；测试文本/正则/捕获档位任一变化即清空结果
 * （结果只属于上次点击「测试」时的输入快照，dtcli/B-1）。
 * 规则字段 example 已更名 description（fix ④：语义泛化为描述）。
 * 捕获数字三档（D13）：智能数字/固定最大/固定最小；固定档命中即哨兵元组、忽略捕获组。
 */
import {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {
    PatternInput,
    SmartSortHighlight,
    SmartSortPattern,
    SmartSortRule,
    SmartSortRuleCompiler,
    type MatchSmartSortPatternResult,
    type SmartSortCaptureKind,
} from '@novel-master/core/smart-sort-rule';
import {Button} from '@/ui/button/Button';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLongTextRow} from '@/ui/preference-row/PreferenceLongTextRow';
import {PreferencePickerRow, type PreferencePickerItem} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {Services} from '@/lib/service/services';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {useUnsavedGuard} from '@/lib/hooks/common/useUnsavedGuard';
import type {RootStackParamList} from '@/lib/hooks/common/types';

type EditorRoute = RouteProp<RootStackParamList, 'SmartSortRuleEditor'>;
type StackNav = NativeStackNavigationProp<RootStackParamList>;

interface DraftFields {
    name: string;
    /** 正则输入框原始文本（可能是 /pattern/flags 字面量风格）。 */
    patternInput: string;
    /** PatternInput.parse(patternInput) 的解析结果（测试/保存消费）。 */
    pattern: string;
    flags: string;
    /** 捕获数字档位（D13）：smart 捕获组提取 / fixed_min 哨兵最前 / fixed_max 沉底。 */
    captureKind: SmartSortCaptureKind;
    description: string;
    enabled: boolean;
}

const DEFAULT_DRAFT: DraftFields = {
    name: '',
    patternInput: '',
    pattern: '',
    flags: '',
    captureKind: 'smart',
    description: '',
    enabled: true,
};

/** 捕获数字三档选项（D13），顺序与任务定稿一致。 */
const CAPTURE_KIND_OPTIONS: ReadonlyArray<PreferencePickerItem<SmartSortCaptureKind>> = [
    {value: 'smart', label: coreT({key: "ui.smart_sort.capture_kind_smart"})},
    {value: 'fixed_max', label: coreT({key: "ui.smart_sort.capture_kind_fixed_max"})},
    {value: 'fixed_min', label: coreT({key: "ui.smart_sort.capture_kind_fixed_min"})},
];

/** 使用说明四段：规则优先级 / 智能数字 / 固定档 / 正则格式（照搜索配置同款）。 */
const HELP_SECTIONS: ReadonlyArray<{title: string; body: string}> = [
    {title: coreT({key: "ui.smart_sort.help_priority_title"}), body: coreT({key: "ui.smart_sort.help_priority_body"})},
    {title: coreT({key: "ui.smart_sort.help_smart_title"}), body: coreT({key: "ui.smart_sort.help_smart_body"})},
    {title: coreT({key: "ui.smart_sort.help_fixed_title"}), body: coreT({key: "ui.smart_sort.help_fixed_body"})},
    {title: coreT({key: "ui.smart_sort.help_regex_title"}), body: coreT({key: "ui.smart_sort.help_regex_body"})},
];

/** 测试结果形态：idle（未测/输入已变化）→ 手动点击后才进入 ok/error。 */
type TestOutcome = {kind: 'idle'} | {kind: 'ok'; result: MatchSmartSortPatternResult} | {kind: 'error'; message: string};

const IDLE_OUTCOME: TestOutcome = {kind: 'idle'};

export function SmartSortRuleEditorScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    // 屏级 override：自动带 ownerRouteKey，转场期间不泄漏到相邻屏 header。
    const setStackOverride = useStackOverrideSetter();
    const navigation = useNavigation<StackNav>();
    const route = useRoute<EditorRoute>();
    const ruleId = route.params?.ruleId;
    /** 使用说明弹窗（标题栏「?」按钮，照搜索配置同款）。 */
    const [helpVisible, setHelpVisible] = useState(false);

    // 标题栏菜单位换「?」帮助按钮（照 SearchEnginesScreen 先例；useFocusEffect
    // 保证其它屏覆盖/返回后重新聚焦时按钮不丢，卸载时一并关闭帮助弹窗）。
    const onScreenFocus = useCallback(() => {
        setStackOverride({
            showMenu: true,
            menuIcon: <HelpIcon color={tokens.primary} />,
            onMenu: () => setHelpVisible(true),
        });
        return () => {
            setStackOverride(undefined);
            setHelpVisible(false);
        };
    }, [setStackOverride, tokens.text]);
    useFocusEffect(onScreenFocus);

    const [draft, setDraft] = useState<DraftFields>(DEFAULT_DRAFT);
    const [testText, setTestText] = useState('');
    const [testOutcome, setTestOutcome] = useState<TestOutcome>(IDLE_OUTCOME);
    const [loading, setLoading] = useState(Boolean(ruleId));
    const [saving, setSaving] = useState(false);
    // baseline 初始即对齐 DEFAULT_DRAFT 快照：加载中与加载失败（catch 只 toast，
    // draft 停在 DEFAULT_DRAFT）都不产生伪 dirty——返回时不误弹「未保存的更改」；
    // 失败后用户再编辑仍正常计 dirty（mobile/B-1）。
    const [baseline, setBaseline] = useState(() => JSON.stringify(DEFAULT_DRAFT));

    const snapshot = useMemo(() => JSON.stringify(draft), [draft]);
    const dirty = snapshot !== baseline;
    const {allowLeaveWithoutPrompt} = useUnsavedGuard(dirty);

    const patchDraft = (patch: Partial<DraftFields>) => {
        setDraft(prev => ({...prev, ...patch}));
    };

    const load = useCallback(async () => {
        if (!ruleId) {
            // 新建规则：baseline 已在 useState 初始化对齐 DEFAULT_DRAFT。
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            // service 只提供 listRules；单条按 id 查找（列表量级小）。
            const rules = await Services.get().smartSortRule.rule.listRules();
            const rule = rules.find(r => r.ruleId === ruleId);
            if (!rule) {
                showToast(coreT({key: "ui.smart_sort.missing_toast"}));
                navigation.goBack();
                return;
            }
            const loaded = toDraft(rule);
            setDraft(loaded);
            setBaseline(JSON.stringify(loaded));
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), error), {kind: 'error'});
        } finally {
            setLoading(false);
        }
    }, [ruleId, navigation, showToast]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    const collectFields = (): DraftFields | null => {
        if (!draft.name.trim()) {
            showToast(coreT({key: "ui.smart_sort.name_required"}), {kind: 'error'});
            return null;
        }
        if (!draft.patternInput.trim()) {
            showToast(coreT({key: "ui.smart_sort.regex_required"}), {kind: 'error'});
            return null;
        }
        // 保存前以 trim 后的输入重新解析（避免尾随空白把字面量拆成裸 pattern）。
        const parsed = PatternInput.parse(draft.patternInput.trim());
        return {
            ...draft,
            name: draft.name.trim(),
            patternInput: draft.patternInput.trim(),
            pattern: parsed.pattern,
            flags: parsed.flags,
            description: draft.description.trim(),
        };
    };

    // ---- 正则匹配测试（fix ②：按钮手动触发，替代旧实时排序预览） ----

    // 输入变化清空结果区：结果只属于上次点击「测试」时的输入快照。
    const changeTestText = useCallback((v: string) => {
        setTestText(v);
        setTestOutcome(IDLE_OUTCOME);
    }, []);

    const runMatchTest = useCallback(() => {
        if (!draft.patternInput.trim()) {
            setTestOutcome({kind: 'error', message: coreT({key: "ui.smart_sort.regex_required"})});
            return;
        }
        // 与保存同口径：trim 后重新解析，避免尾随空白拆坏字面量；档位随当前
        // 捕获数字选择传入（fixed 档 tuple 显哨兵文案，D13）。
        const parsed = PatternInput.parse(draft.patternInput.trim());
        setTestOutcome({
            kind: 'ok',
            result: SmartSortPattern.match(parsed.pattern, parsed.flags, testText, draft.captureKind),
        });
    }, [draft.patternInput, draft.captureKind, testText]);

    const handleSave = async () => {
        const fields = collectFields();
        if (!fields) {
            return;
        }
        // 保存前走同一校验（非法正则/flags/捕获组——smart 档才强制捕获组），
        // 提示语与测试一致；校验失败走 Result 收口（错误通道迁移四期）。
        const draftCheck = SmartSortRuleCompiler.validateDraft({
            name: fields.name,
            pattern: fields.pattern,
            flags: fields.flags,
            captureKind: fields.captureKind,
        });
        if (!draftCheck.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.cannot_save"}), draftCheck.error), {kind: 'error'});
            return;
        }
        setSaving(true);
        try {
            const payload = {
                name: fields.name,
                pattern: fields.pattern,
                flags: fields.flags,
                captureKind: fields.captureKind,
                description: fields.description === '' ? null : fields.description,
                enabled: fields.enabled,
            };
            if (ruleId) {
                await Services.get().smartSortRule.rule.updateRule(ruleId, payload);
            } else {
                await Services.get().smartSortRule.rule.createRule(payload);
            }
            setBaseline(snapshot);
            showToast(coreT({key: "ui.smart_sort.saved_done"}), {kind: 'success'});
            allowLeaveWithoutPrompt();
            navigation.goBack();
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), error), {kind: 'error'});
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <SettingsPage testID="smart-sort-rule-editor">
                <ListStateView kind="loading" testID="smart-sort-rule-editor-state" />
            </SettingsPage>
        );
    }

    // 捕获档提示文案：smart / fixed_min（前 N 字）/ 其余（后 N 字）
    let captureHint: string;
    switch (draft.captureKind) {
        case 'smart': {
            captureHint = coreT({key: "ui.smart_sort.capture_smart_hint"});
            break;
        }
        case 'fixed_min': {
            captureHint = coreT({key: "ui.smart_sort.capture_hint_before"});
            break;
        }
        default: {
            captureHint = coreT({key: "ui.smart_sort.capture_hint_after"});
        }
    }

    // 匹配结果区：待测提示 / 报错红字 / 命中（高亮 + 元组小字 + 计数）/ 正则非法
    let resultNode: ReactNode;
    if (testOutcome.kind === 'idle') {
        resultNode = <Text style={[styles.resultText, {color: tokens.textSecondary}]}>{coreT({key: "ui.smart_sort.result_pending"})}</Text>;
    } else if (testOutcome.kind === 'error') {
        resultNode = <Text style={[styles.resultText, {color: tokens.danger}]}>{testOutcome.message}</Text>;
    } else if (testOutcome.result.ok) {
        resultNode = (
            <>
                {/* 高亮渲染（fix-desc-and-highlight）：core 单源切分
                    （SmartSortHighlight.splitSegments）按匹配偏移把原文切
                    成普通段/匹配段，嵌套 Text 继承 monospace 样式；多行
                    文本在 Text 内自然换行。 */}
                <Text style={[styles.resultText, {color: tokens.text}]}>
                    {SmartSortHighlight.splitSegments(testText, testOutcome.result.matches).map((seg, i) =>
                        seg.matched ? (
                            <Text key={i} style={{color: tokens.primary}}>
                                {seg.text}
                            </Text>
                        ) : (
                            <Text key={i}>{seg.text}</Text>
                        ),
                    )}
                </Text>
                {/* 每处匹配的提取元组小字（D13）：匹配文本 → tuple 展示，
                    null 显「无序号」；固定档恒显哨兵文案。 */}
                {testOutcome.result.matches.length > 0 ? (
                    <View style={styles.tupleList}>
                        {testOutcome.result.matches.map((m, i) => (
                            <Text key={`${m.index}-${i}`} style={[styles.tupleRow, {color: tokens.textSecondary}]}>
                                {`${m.text || coreT({key: "ui.smart_sort.no_match_text"})} → ${m.tuple ?? coreT({key: "ui.smart_sort.no_tuple"})}`}
                            </Text>
                        ))}
                    </View>
                ) : null}
                <Text style={[styles.resultCount, {color: tokens.textSecondary}]}>{testOutcome.result.matches.length > 0 ? coreT({key: "ui.smart_sort.match_count", params: {count: testOutcome.result.matches.length}}) : coreT({key: "ui.smart_sort.no_matches"})}</Text>
            </>
        );
    } else {
        resultNode = <Text style={[styles.resultText, {color: tokens.danger}]}>{coreT({key: "ui.smart_sort.regex_invalid", params: {detail: testOutcome.result.error}})}</Text>;
    }

    return (
        <>
            <SettingsPage
                testID="smart-sort-rule-editor"
                footer={<SettingsFooter testID="smart-sort-rule-save" label={coreT({key: "ui.common.save"})} loading={saving} onPress={() => handleSave().catch(() => undefined)} />}
            >
                {dirty ? <Text style={[styles.unsaved, {color: tokens.danger}]}>{coreT({key: "ui.common.unsaved_changes"})}</Text> : null}
                <PreferenceGroup>
                    <PreferenceSwitchRow testID="smart-sort-rule-enabled" accessibilityLabel={coreT({key: "ui.smart_sort.enable_label"})} title={coreT({key: "ui.smart_sort.enable_label"})} preference={{mode: 'draft', value: draft.enabled, onChange: enabled => patchDraft({enabled})}} />
                    <PreferenceTextRow testID="smart-sort-rule-name" accessibilityLabel={coreT({key: "ui.common.name"})} title={coreT({key: "ui.common.name"})} placeholder={coreT({key: "ui.smart_sort.name_example"})} preference={{mode: 'draft', value: draft.name, onChange: name => patchDraft({name})}} />
                    <PreferenceTextRow
                        testID="smart-sort-rule-regex"
                        accessibilityLabel={coreT({key: "ui.smart_sort.regex_label"})}
                        title={coreT({key: "ui.smart_sort.regex_label"})}
                        help={coreT({key: "ui.smart_sort.regex_hint"})}
                        placeholder={coreT({key: "ui.smart_sort.regex_example"})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        validate={text => {
                            if (!text.trim()) {
                                return coreT({key: "ui.smart_sort.regex_required"});
                            }
                            // 与保存、测试同一口径（可编译、flags 合法、smart 档要有捕获组）；名称另有必填校验，这里给占位名。
                            const parsed = PatternInput.parse(text.trim());
                            const check = SmartSortRuleCompiler.validateDraft({name: 'rule', pattern: parsed.pattern, flags: parsed.flags, captureKind: draft.captureKind});
                            return check.ok ? undefined : coreT({key: "ui.smart_sort.regex_invalid", params: {detail: check.error.message}});
                        }}
                        preference={{mode: 'draft', value: draft.patternInput, onChange: text => {
                            // 输入框文本同步解析为 pattern/flags（非法字面量自动当裸 pattern）；
                            // 正则变了旧结果就不再属于当前输入，一并清空（dtcli/B-1）。
                            patchDraft({patternInput: text, ...PatternInput.parse(text)});
                            setTestOutcome(IDLE_OUTCOME);
                        }}}
                    />
                    <PreferencePickerRow testID="smart-sort-rule-capture" accessibilityLabel={coreT({key: "ui.smart_sort.capture_label"})} title={coreT({key: "ui.smart_sort.capture_label"})} help={captureHint} items={CAPTURE_KIND_OPTIONS} sheetTitle={coreT({key: "ui.smart_sort.capture_picker_title"})} preference={{mode: 'draft', value: draft.captureKind, onChange: captureKind => {
                        // 档位影响 tuple 提取，旧结果同样失效（dtcli/B-1，照 changeTestText 范式）。
                        patchDraft({captureKind});
                        setTestOutcome(IDLE_OUTCOME);
                    }}} />
                    <PreferenceLongTextRow testID="smart-sort-rule-description" accessibilityLabel={coreT({key: "ui.common.description"})} title={coreT({key: "ui.common.description"})} placeholder={coreT({key: "ui.smart_sort.desc_hint"})} preference={{mode: 'draft', value: draft.description, onChange: description => patchDraft({description})}} />
                </PreferenceGroup>
                <SettingsCard title={coreT({key: "ui.common.test"})} hint={coreT({key: "ui.smart_sort.test_hint_mobile"})}>
                    <Text style={[styles.fieldLabel, {color: tokens.textSecondary}]}>{coreT({key: "ui.smart_sort.test_text_label"})}</Text>
                    <TextInput testID="smart-sort-rule-test-text" style={[styles.testInput, {color: tokens.text, borderColor: tokens.border, backgroundColor: tokens.background}]} multiline value={testText} onChangeText={changeTestText} placeholder={coreT({key: "ui.smart_sort.test_text_placeholder"})} placeholderTextColor={tokens.textTertiary} textAlignVertical="top" />
                    <Button mode="outlined" tone="primary" onPress={runMatchTest} testID="smart-sort-rule-test-run">
                        {coreT({key: "ui.common.test"})}
                    </Button>
                    <Text style={[styles.fieldLabel, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.result"})}</Text>
                    <View style={[styles.resultBox, {backgroundColor: tokens.bgSecondary, borderColor: tokens.borderLight}]}>{resultNode}</View>
                </SettingsCard>
            </SettingsPage>
            {/* 使用说明弹窗：规则优先级 / 智能数字 / 固定档 / 正则格式四段，各一张卡片，照搜索配置同款。 */}
            <ModalShell visible={helpVisible} onClose={() => setHelpVisible(false)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                <Text style={[styles.helpTitle, {color: tokens.text}]}>{coreT({key: "ui.smart_sort.help_title"})}</Text>
                <ScrollView style={styles.helpScroll}>
                    {HELP_SECTIONS.map(section => (
                        <SettingsCard key={section.title} title={section.title}>
                            <Text style={[styles.helpBody, {color: tokens.textSecondary}]}>{section.body}</Text>
                        </SettingsCard>
                    ))}
                </ScrollView>
                <Button mode="text" onPress={() => setHelpVisible(false)} testID="smart-sort-rule-help-close">
                    {coreT({key: "ui.common.close"})}
                </Button>
            </ModalShell>
        </>
    );
}

function toDraft(rule: SmartSortRule): DraftFields {
    return {
        name: rule.name,
        // 回显：pattern+flags 拼回 /pattern/flags 字面量风格（flags 空则 /pattern/），
        // 再解析回同一 pattern/flags（core 单测保障 round-trip）。
        patternInput: PatternInput.format(rule.pattern, rule.flags),
        pattern: rule.pattern,
        flags: rule.flags,
        captureKind: rule.captureKind,
        description: rule.description ?? '',
        enabled: rule.enabled,
    };
}

const styles = StyleSheet.create({
    helpPanel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    helpTitle: {fontSize: 17, fontWeight: '600', marginBottom: 14},
    helpScroll: {maxHeight: 420},
    helpBody: {fontSize: 13, lineHeight: 19},
    unsaved: {
        fontSize: 13,
        textAlign: 'center',
        marginBottom: 4,
        paddingHorizontal: 16,
    },
    fieldLabel: {
        fontSize: 13,
        marginBottom: 4,
    },
    testInput: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        minHeight: 72,
        maxHeight: 140,
        fontSize: 15,
        marginBottom: 10,
    },
    tupleList: {
        marginTop: 8,
        gap: 2,
    },
    tupleRow: {
        fontFamily: 'monospace',
        fontSize: 12,
        lineHeight: 16,
    },
    resultBox: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 12,
        padding: 14,
        minHeight: 56,
    },
    resultText: {
        fontFamily: 'monospace',
        fontSize: 14,
        lineHeight: 20,
    },
    resultCount: {
        fontSize: 12,
        lineHeight: 16,
        marginTop: 8,
    },
});
