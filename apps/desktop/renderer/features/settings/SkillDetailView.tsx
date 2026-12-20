/**
 * 设置 · 技能详情页（desktop）：文件列表 + read/edit 双态（复用 CodeEditor，
 * 照 PreviewPane 形态但独立视图，不耦合 WorkspaceTree）。
 *
 * - SKILL.md 置顶排序且为保留入口（不可删除、不可新建同名）。
 * - 新建辅助文件：相对路径校验（必填 / 禁 `..` / 禁 SKILL.md / 域内查重）。
 * - 未保存离开（切文件 / 返回）时确认拦截。
 * - 技能被删（清单不再含）时安全踢回上一级。
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { coreT } from "@shared/logic/core-i18n";
import type { SkillsQueryRequest } from "@shared/ipc-types";
import { ipcProjectsList, ipcSkillsQuery, ipcSkillsUpdate, ipcVfsDelete, ipcVfsPath, ipcVfsRead, ipcVfsResolveRoot, ipcVfsWrite } from "@/ipc/client";
import { CodeEditor } from "@/components/ui/CodeEditor";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { TextPromptModal } from "@/components/ui/TextPromptModal";
import { showToast } from "@/components/ui/show-toast";
import type { SettingsNavHandle } from "./settings-nav";
import { SettingsPanel } from "./settings-ui";

/** SKILL.md 置顶，其余按路径字典序。 */
function sortSkillFiles(files: readonly string[]): string[] {
    return [...files].sort((a, b) => {
        if (a === "SKILL.md") {
            return -1;
        }
        if (b === "SKILL.md") {
            return 1;
        }
        return a.localeCompare(b);
    });
}

const SKILL_ENTRY_FILE = "SKILL.md";

export function SkillDetailView({ nav }: { nav: SettingsNavHandle }) {
    const ref = nav.navState.viewingSkillRef;
    const [files, setFiles] = useState<string[]>([]);
    const [projectName, setProjectName] = useState<string | undefined>();
    const [displayName, setDisplayName] = useState<string | null>(null);
    const [selected, setSelected] = useState<string>(SKILL_ENTRY_FILE);
    const [mode, setMode] = useState<"read" | "edit">("read");
    const [content, setContent] = useState("");
    const [savedContent, setSavedContent] = useState("");
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [missing, setMissing] = useState(false);
    const [createFileOpen, setCreateFileOpen] = useState(false);
    const [deleteFileConfirm, setDeleteFileConfirm] = useState<string | null>(
        null,
    );
    const [leaveConfirm, setLeaveConfirm] = useState<null | (() => void)>(null);
    // 选中文件的树内绝对路径（hover title 用）：技能根按业务编号经 IPC 取（界面
    // 不自拼 `/meta/skills/…` 模板），渲染期不能发 IPC，effect 里 join 好存 state，
    // 根未到位前按空态渲染（vfs-path-interface §2/§5.4）。路径标签本体直接显示
    // 技能内相对路径 `selected`，不再拼根。
    const [visiblePath, setVisiblePath] = useState("");

    const domain = ref?.domain ?? "global";
    let listRequest: SkillsQueryRequest;
    if (domain === "global") {
        listRequest = { domain: "global", ...(ref?.name != null ? { name: ref.name } : {}) };
    } else {
        listRequest = { domain: "project", projectId: ref?.projectId, ...(ref?.name != null ? { name: ref.name } : {}) };
    }

    const resolveVisiblePath = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const root = await ipcVfsResolveRoot({ scope: "skills", skillDomain: domain, projectId: ref?.projectId });
        if (!root.ok || isCancelled()) {
            return;
        }
        const joined = await ipcVfsPath({ op: "join", base: root.data.rootPath, segments: [selected] });
        if (!isCancelled() && joined.ok && joined.data.path != null) {
            setVisiblePath(joined.data.path);
        }
    }, [ref, domain, selected]);
    useEffect(() => {
        if (ref == null) {
            setVisiblePath("");
            return;
        }
        let cancelled = false;
        void resolveVisiblePath(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [ref, domain, selected, resolveVisiblePath]);

    const reloadFiles = useCallback(async () => {
        if (ref == null) {
            return;
        }
        const res = await ipcSkillsQuery(listRequest);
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
        setDisplayName(entry.displayName ?? null);
        setFiles(sortSkillFiles(entry.files));
    }, [ref, listRequest]);

    const resolveSkillFilePath = useCallback(async (path: string): Promise<string | null> => {
        // nm-style: keep-branch — 技能引用缺失时提前返回 null，解析路径主体保持平铺。
        if (ref == null) {
            return null;
        }
        const root = await ipcVfsResolveRoot({ scope: "skills", skillDomain: domain, projectId: ref.projectId });
        if (!root.ok) {
            showToast(root.error.message);
            return null;
        }
        const target = await ipcVfsPath({ op: "join", base: root.data.rootPath, segments: [path] });
        if (!target.ok || target.data.path == null) {
            showToast(target.ok ? coreT({key: "ui.vfs.invalid_action"}) : target.error.message);
            return null;
        }
        return target.data.path;
    }, [ref, domain]);

    const loadFile = useCallback(
        async (path: string) => {
            if (ref == null) {
                return;
            }
            setLoading(true);
            try {
                const target = await resolveSkillFilePath(path);
                if (target == null) {
                    return;
                }
                const res = await ipcVfsRead({ path: target });
                if (!res.ok) {
                    showToast(res.error.message);
                    return;
                }
                const next = res.data.content;
                setContent(next);
                setSavedContent(next);
            } finally {
                setLoading(false);
            }
        },
        [ref, resolveSkillFilePath],
    );

    useEffect(() => {
        if (ref == null) {
            return;
        }
        setSelected(SKILL_ENTRY_FILE);
        setMode("read");
        setMissing(false);
        void reloadFiles();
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
    }, [ref?.domain, ref?.projectId, ref?.name]);

    // deps 含技能三元组：同页覆写 viewingSkillRef（导航守卫确认后切技能）时强制随新技能重载，
    // 避免上一技能的脏内容挂到新技能名下。
    useEffect(() => {
        if (ref != null && !missing) {
            void loadFile(selected);
            setMode("read");
        }
    }, [selected, missing, ref?.domain, ref?.projectId, ref?.name]);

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
        if (ref == null || !isDirty) {
            return;
        }
        setSaving(true);
        try {
            if (selected === SKILL_ENTRY_FILE) {
                const res = await ipcSkillsUpdate({
                    location: {
                        domain: ref.domain,
                        ...(ref.domain === "project" && ref.projectId != null ? { projectId: ref.projectId } : {}),
                        name: ref.name,
                    },
                    source: content,
                });
                if (!res.ok) {
                    showToast(`${coreT({key: "ui.common.save_failed"})}：${res.error.message}`);
                    return;
                }
            } else {
                const target = await resolveSkillFilePath(selected);
                if (target == null) {
                    return;
                }
                const res = await ipcVfsWrite({ path: target, content, lastKnownContent: savedContent });
                if (!res.ok) {
                    showToast(`${coreT({key: "ui.common.save_failed"})}：${res.error.message}`);
                    return;
                }
            }
            setSavedContent(content);
            showToast(coreT({key: "ui.skills.file_saved"}));
        } finally {
            setSaving(false);
        }
    }, [ref, isDirty, selected, content, savedContent, resolveSkillFilePath]);

    const createFile = async (rawPath: string) => {
        const path = rawPath.trim().replace(/^\/+/, "");
        if (path.length === 0) {
            showToast(coreT({key: "ui.skills.path_relative_required"}));
            return;
        }
        if (path.includes("..")) {
            showToast(coreT({key: "ui.skills.path_no_dotdot"}));
            return;
        }
        if (path === SKILL_ENTRY_FILE) {
            showToast(coreT({key: "ui.skills.file_entry_protected"}));
            return;
        }
        if (files.includes(path)) {
            showToast(coreT({key: "ui.skills.file_exists"}));
            return;
        }
        const target = await resolveSkillFilePath(path);
        if (target == null) {
            return;
        }
        const res = await ipcVfsWrite({ path: target, content: "" });
        if (!res.ok) {
            showToast(res.error.message);
            return;
        }
        await reloadFiles();
        setSelected(path);
        setMode("edit");
    };

    const deleteFile = async (path: string) => {
        // SKILL.md 为保留入口，列表行不提供删除；此处仅兜底
        if (path === SKILL_ENTRY_FILE) {
            showToast(coreT({key: "ui.skills.file_entry_delete_protected"}));
            return;
        }
        // 技能文件 = VFS 文件（树内绝对路径，技能根 IPC 取 + join 相对路径）；
        // core SkillService 暂无单文件删除端口，这里复用 VFS delete（与技能写入同存储）。
        const root = await ipcVfsResolveRoot({ scope: "skills", skillDomain: domain, projectId: ref?.projectId });
        if (!root.ok) {
            showToast(root.error.message);
            return;
        }
        const target = await ipcVfsPath({ op: "join", base: root.data.rootPath, segments: [path] });
        if (!target.ok || target.data.path == null) {
            showToast(target.ok ? coreT({key: "ui.vfs.invalid_action"}) : target.error.message);
            return;
        }
        const res = await ipcVfsDelete({ path: target.data.path });
        if (!res.ok) {
            showToast(res.error.message);
            return;
        }
        await reloadFiles();
        if (selected === path) {
            setSelected(SKILL_ENTRY_FILE);
        }
        showToast(coreT({key: "ui.skills.aux_deleted"}));
    };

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
                    languagePath={selected}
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
                <aside className="skill-detail__files">
                    <div className="skill-detail__files-head">
                        <span>{coreT({key: "ui.common.file"})}</span>
                        <button
                            type="button"
                            className="skill-detail__file-add"
                            aria-label={coreT({key: "ui.skills.new_aux_file"})}
                            onClick={() => setCreateFileOpen(true)}
                        >
                            ＋
                        </button>
                    </div>
                    {files.map((path) => (
                        <div
                            key={path}
                            className={`skill-detail__file-row${
                path === selected ? " is-active" : ""
              }`}
                        >
                            <button
                                type="button"
                                className="skill-detail__file-open"
                                onClick={() => guarded(() => setSelected(path))}
                            >
                                <span aria-hidden>{path === SKILL_ENTRY_FILE ? "⚡" : "📄"}</span>
                                <span>{path}</span>
                                {path === SKILL_ENTRY_FILE ? (
                                    <span className="skill-detail__entry-tag">{coreT({key: "ui.skills.entry_file_tag"})}</span>
                                ) : null}
                            </button>
                            {path !== SKILL_ENTRY_FILE ? (
                                <button
                                    type="button"
                                    className="skill-detail__file-delete"
                                    aria-label={coreT({key: "ui.skills.delete_file_aria", params: {path}})}
                                    onClick={() => setDeleteFileConfirm(path)}
                                >
                                    ×
                                </button>
                            ) : null}
                        </div>
                    ))}
                </aside>
                <div className="skill-detail__editor">
                    <div className="skill-detail__editor-head">
                        <span className="skill-detail__path-chip" title={visiblePath}>
                            {selected}
                        </span>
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

            <TextPromptModal
                open={createFileOpen}
                title={coreT({key: "ui.skills.new_aux_file"})}
                label={coreT({key: "ui.skills.path_relative_label"})}
                placeholder="references/x.md"
                confirmLabel={coreT({key: "ui.skills.create_and_edit"})}
                onClose={() => setCreateFileOpen(false)}
                onConfirm={createFile}
            />

            <ConfirmModal
                open={deleteFileConfirm != null}
                title={coreT({key: "ui.skills.delete_aux_title"})}
                message={coreT({key: "ui.skills.delete_confirm_named", params: {name: deleteFileConfirm ?? "", scope: ""}})}
                danger
                onConfirm={() => {
                    const path = deleteFileConfirm;
                    setDeleteFileConfirm(null);
                    if (path != null) {
                        void deleteFile(path);
                    }
                }}
                onCancel={() => setDeleteFileConfirm(null)}
            />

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
