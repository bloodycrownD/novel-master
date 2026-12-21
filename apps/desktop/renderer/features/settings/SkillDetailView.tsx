/**
 * 设置 · 技能详情页（desktop）：只看 / 改这一个技能的 SKILL.md，read/edit 双态
 * （复用 CodeEditor，照 PreviewPane 形态但独立视图，不耦合 WorkspaceTree）。
 *
 * - 技能目录下的其他文件不在这里管，归文件管理器。
 * - 未保存离开时确认拦截。
 * - 技能被删（清单不再含）时安全踢回上一级。
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { coreT } from "@shared/logic/core-i18n";
import { SKILL_ENTRY_FILE, SkillDtoCodec, type Skill } from "@shared/logic/skills";
import type { SkillsQueryRequest } from "@shared/ipc-types";
import { ipcProjectsList, ipcSkillsQuery, ipcSkillsUpdate } from "@/ipc/client";
import { CodeEditor } from "@/components/ui/CodeEditor";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { showToast } from "@/components/ui/show-toast";
import type { SettingsNavHandle } from "./settings-nav";
import { SettingsPanel } from "./settings-ui";

export function SkillDetailView({ nav }: { nav: SettingsNavHandle }) {
    const ref = nav.navState.viewingSkillRef;
    const [projectName, setProjectName] = useState<string | undefined>();
    const [skill, setSkill] = useState<Skill | null>(null);
    const [displayName, setDisplayName] = useState<string | null>(null);
    const [mode, setMode] = useState<"read" | "edit">("read");
    const [content, setContent] = useState("");
    const [savedContent, setSavedContent] = useState("");
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [missing, setMissing] = useState(false);
    const [leaveConfirm, setLeaveConfirm] = useState<null | (() => void)>(null);

    const domain = ref?.domain ?? "global";
    let listRequest: SkillsQueryRequest;
    if (domain === "global") {
        listRequest = { domain: "global", ...(ref?.name != null ? { name: ref.name } : {}) };
    } else {
        listRequest = { domain: "project", projectId: ref?.projectId, ...(ref?.name != null ? { name: ref.name } : {}) };
    }

    useEffect(() => {
        if (ref != null) {
            let cancelled = false;
            setMode("read");
            setMissing(false);
            setLoading(true);
            void ipcSkillsQuery(listRequest).then((res) => {
                // nm-style: keep-branch — 组件已卸载或查询失败时不再落状态，加载主体保持平铺。
                if (cancelled) {
                    return;
                }
                setLoading(false);
                if (!res.ok) {
                    showToast(res.error.message);
                    return;
                }
                const entry = res.data.find((s) => s.name === ref.name) ?? res.data[0];
                if (entry == null) {
                    // 技能已被删除（或正被覆盖复制途中）→ 安全踢回
                    setMissing(true);
                    return;
                }
                setSkill(entry);
                setDisplayName(entry.displayName ?? null);
                const next = entry.source ?? "";
                setContent(next);
                setSavedContent(next);
            });
            if (ref.domain === "project") {
                void ipcProjectsList().then((res) => {
                    if (res.ok) {
                        const project = res.data.find((p) => p.id === ref.projectId);
                        setProjectName(project?.name);
                    }
                });
            } else {
                setProjectName(undefined);
            }
            return () => {
                cancelled = true;
            };
        }
    }, [ref?.domain, ref?.projectId, ref?.name]);

    const isDirty = content !== savedContent;

    // dirty 上报（通用通道 nav.dirtyViews）：isDirty 变化持续同步；挂载首跑即写入
    // 当前值，清掉异常卸载残留的脏标记（自愈）；卸载时清标记（守卫确认导航切走后
    // 不留死 view，下次进入由首跑重新写入）。SettingsOverlay 的导航守卫读同一集合。
    useEffect(() => {
        if (isDirty) {
            nav.dirtyViews.add("skillDetail");
        } else {
            nav.dirtyViews.delete("skillDetail");
        }
        return () => {
            nav.dirtyViews.delete("skillDetail");
        };
    }, [isDirty, nav]);

    /** dirty 时先弹确认再执行动作（isDirty 单独判定：编辑后切「查看」模式 content
     * 不清、dirty 仍在，同样须拦截——mode 条件会漏掉这条路径）。 */
    const guarded = (action: () => void) => {
        if (isDirty) {
            setLeaveConfirm(() => action);
            return;
        }
        action();
    };

    const save = useCallback(async () => {
        if (skill == null || !isDirty) {
            return;
        }
        setSaving(true);
        try {
            const edited = SkillDtoCodec.fromSource({
                name: skill.name,
                domain: skill.domain,
                projectId: skill.projectId,
                version: skill.version,
                source: content,
            });
            const res = await ipcSkillsUpdate({
                location: {
                    domain: skill.domain,
                    ...(skill.domain === "project" && skill.projectId != null ? { projectId: skill.projectId } : {}),
                    name: skill.name,
                },
                skill: SkillDtoCodec.to(edited),
            });
            if (!res.ok) {
                showToast(`${coreT({key: "ui.common.save_failed"})}：${res.error.message}`);
                return;
            }
            setSkill(edited);
            setDisplayName(edited.displayName ?? null);
            setSavedContent(content);
            showToast(coreT({key: "ui.skills.file_saved"}));
        } finally {
            setSaving(false);
        }
    }, [skill, isDirty, content]);

    if (ref == null) {
        return (
            <SettingsPanel>
                <p className="settings-error">{coreT({key: "ui.skills.unspecified"})}</p>
            </SettingsPanel>
        );
    }

    if (missing) {
        return (
            <SettingsPanel>
                <p className="settings-error">{coreT({key: "ui.skills.missing_panel"})}</p>
                <Button variant="primary" onClick={() => nav.pop()}>
                    {coreT({key: "ui.skills.back_to_manage"})}
                </Button>
            </SettingsPanel>
        );
    }

    let fileBody: ReactNode;
    if (loading) {
        fileBody = <p className="skill-detail__empty">{coreT({key: "ui.common.loading"})}</p>;
    } else if (mode === "read") {
        fileBody = <pre className="skill-detail__content">{content || coreT({key: "ui.common.empty_file"})}</pre>;
    } else {
        fileBody = (
            <>
                <CodeEditor
                    id="skill-editor"
                    aria-label={coreT({key: "ui.skills.editor_title"})}
                    value={content}
                    languagePath={SKILL_ENTRY_FILE}
                    onChange={setContent}
                    onSave={() => void save()}
                />
                <div className="skill-detail__status">
                    <span>{isDirty ? coreT({key: "ui.skills.unsaved_hint"}) : coreT({key: "ui.common.saved"})}</span>
                </div>
            </>
        );
    }

    return (
        <SettingsPanel>
            <div className="skill-detail__head">
                {/* 展示名贯通（M1-38/39）：标题显示 displayName，与 name 不同时在旁边标注身份 name。 */}
                <span className="skill-detail__name">{displayName ?? ref.name}</span>
                {displayName != null && displayName !== ref.name ? (
                    <span className="skill-domain-badge">{ref.name}</span>
                ) : null}
                <span className="skill-domain-badge">
                    {domain === "project"
                        ? coreT({key: "ui.skills.domain_project_line", params: {project: projectName ?? ref.projectId ?? ""}})
                        : coreT({key: "ui.skills.domain_global_line"})}
                </span>
            </div>
            <div className="skill-detail__body">
                <div className="skill-detail__editor">
                    <div className="skill-detail__editor-head">
                        <span className="skill-detail__path-chip">{SKILL_ENTRY_FILE}</span>
                        <SegmentedControl
                            aria-label={coreT({key: "ui.skills.file_mode_label"})}
                            value={mode}
                            options={[
                                { value: "read", label: coreT({key: "ui.common.view"}) },
                                { value: "edit", label: coreT({key: "ui.common.edit"}) },
                            ]}
                            onChange={setMode}
                        />
                        {mode === "edit" ? (
                            <Button
                                variant="primary"
                                disabled={!isDirty || saving}
                                onClick={() => void save()}
                            >
                                {saving ? coreT({key: "ui.common.saving"}) : coreT({key: "ui.common.save"})}
                            </Button>
                        ) : null}
                        <Button onClick={() => guarded(() => nav.pop())}>{coreT({key: "ui.common.back"})}</Button>
                    </div>
                    {fileBody}
                </div>
            </div>

            <ConfirmModal
                open={leaveConfirm != null}
                title={coreT({key: "ui.common.unsaved_changes"})}
                message={coreT({key: "ui.common.unsaved_discard_msg"})}
                danger
                onConfirm={() => {
                    const action = leaveConfirm;
                    setLeaveConfirm(null);
                    action?.();
                }}
                onCancel={() => setLeaveConfirm(null)}
            />
        </SettingsPanel>
    );
}
