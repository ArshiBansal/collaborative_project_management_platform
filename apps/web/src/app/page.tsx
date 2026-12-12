"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import type { TaskType } from "@project/contracts";
import type { Member, Organization, User } from "../features/auth/types";
import type { Column } from "../features/boards/types";
import type { Project } from "../features/projects/types";
import type { Attachment, Comment, Label, Task } from "../features/tasks/types";
import { API, request } from "../lib/api";
import { dateInputValue, initials, prettyDate } from "../lib/format";

type Team = { id: string; name: string; description: string; members: { user: User }[] };
type Invitation = { id: string; email: string; role: string; expiresAt: string };
type Activity = { id: string; action: string; entityType: string; details: { title?: string }; createdAt: string };
const taskTypeLabels: Record<TaskType, string> = {
  FEATURE: "Feature",
  BUG: "Bug",
  CHORE: "Chore",
  DOCS: "Docs",
  SPIKE: "Spike",
};

function isTaskOverdue(task: Pick<Task, "dueAt" | "columnId">, doneColumnId?: string): boolean {
  return Boolean(task.dueAt && task.columnId !== doneColumnId && new Date(task.dueAt).getTime() < Date.now());
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState("");
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [columns, setColumns] = useState<Column[]>([]);
  const [listTasks, setListTasks] = useState<Task[]>([]);
  const [nextTaskCursor, setNextTaskCursor] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"board" | "list">("board");
  const [listRefreshTrigger, setListRefreshTrigger] = useState(0);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [labelFilter, setLabelFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [invitationToken, setInvitationToken] = useState("");
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [editingTask, setEditingTask] = useState(false);
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [draggedTask, setDraggedTask] = useState<Task | null>(null);
  const [taskComments, setTaskComments] = useState<Comment[]>([]);
  const [taskAttachments, setTaskAttachments] = useState<Attachment[]>([]);
  const [showActivity, setShowActivity] = useState(false);
  const [showWorkspaceSettings, setShowWorkspaceSettings] = useState(false);
  const [labels, setLabels] = useState<Label[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviteUrl, setInviteUrl] = useState("");
  const [editingCommentId, setEditingCommentId] = useState("");
  const [taskFilterDue, setTaskFilterDue] = useState("ALL");
  const searchInput = useRef<HTMLInputElement>(null);
  const taskListRequestId = useRef(0);

  const activeOrganization = organizations.find((org) => org.id === organizationId);
  const canEdit = activeOrganization?.role !== "VIEWER";
  const canManageMembers = activeOrganization?.role === "OWNER" || activeOrganization?.role === "ADMIN";

  const signOut = useCallback(async () => {
    await fetch(`${API}/api/auth/logout`, { method: "POST", credentials: "include" }).catch(() => undefined);
    setUser(null);
    setToken("");
    setOrganizations([]);
    setProjects([]);
    setColumns([]);
    localStorage.removeItem("northstar.organization");
  }, []);

  const refreshBoard = useCallback(async (accessToken: string, orgId: string, selectedProject: string) => {
    const [projectResult, activityResult, labelResult, memberResult] = await Promise.all([
      request<{ projects: Project[] }>("/projects", accessToken, orgId),
      request<{ activities: Activity[] }>("/activity", accessToken, orgId),
      request<{ labels: Label[] }>("/labels", accessToken, orgId),
      request<{ members: Member[] }>("/members", accessToken, orgId),
    ]);
    setProjects(projectResult.projects);
    setLabels(labelResult.labels);
    setMembers(memberResult.members);
    const resolvedProjectId = selectedProject && projectResult.projects.some((project) => project.id === selectedProject)
      ? selectedProject
      : projectResult.projects[0]?.id ?? "";
    setProjectId(resolvedProjectId);
    const board = resolvedProjectId
      ? await request<{ board: { columns: Column[] } | null }>(`/projects/${resolvedProjectId}/board`, accessToken, orgId)
      : { board: null };
    setColumns(board.board?.columns ?? []);
    setActivities(activityResult.activities);
  }, []);

  const boot = useCallback(async () => {
    try {
      const refresh = await fetch(`${API}/api/auth/refresh`, { method: "POST", credentials: "include" });
      if (!refresh.ok) return;
      const { accessToken } = await refresh.json();
      const profile = await fetch(`${API}/api/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: "include",
      });
      if (!profile.ok) return;
      let data = await profile.json();
      const invite = new URLSearchParams(window.location.search).get("invite");
      if (invite) {
        const acceptance = await fetch(`${API}/api/auth/invitations/accept`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ token: invite }),
        });
        const acceptanceResult = await acceptance.json();
        if (!acceptance.ok) throw new Error(acceptanceResult.error ?? "Could not accept this invitation.");
        const updatedProfile = await fetch(`${API}/api/auth/me`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          credentials: "include",
        });
        if (!updatedProfile.ok) throw new Error("Could not load your project space.");
        data = await updatedProfile.json();
        window.history.replaceState({}, "", window.location.pathname);
      }
      setToken(accessToken);
      setUser(data.user);
      setOrganizations(data.organizations);
      const rememberedId = localStorage.getItem("northstar.organization");
      const orgId = data.organizations.some((org: Organization) => org.id === rememberedId)
        ? rememberedId
        : data.organizations[0]?.id;
      if (orgId) {
        setOrganizationId(orgId);
        const rememberedProject = sessionStorage.getItem(`northstar.project.${orgId}`) ?? "";
        await refreshBoard(accessToken, orgId, rememberedProject);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not connect to the project API.");
    } finally {
      setLoading(false);
    }
  }, [refreshBoard]);

  useEffect(() => { void boot(); }, [boot]);

  useEffect(() => {
    const invite = new URLSearchParams(window.location.search).get("invite");
    if (invite) {
      setInvitationToken(invite);
      setAuthMode("register");
    }
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInput.current?.focus();
      }
      if (event.key === "Escape") {
        setSelectedTask(null);
        setShowTaskForm(false);
        setShowProjectForm(false);
        setEditingProject(null);
        setShowActivity(false);
        setEditingTask(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const reload = useCallback(async () => {
    if (!token || !organizationId) return;
    try {
      await refreshBoard(token, organizationId, projectId);
      setListRefreshTrigger((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load your project space.");
    }
  }, [organizationId, projectId, refreshBoard, token]);

  async function loadWorkspaceSettings() {
    if (!token || !organizationId) return;
    try {
      const [memberResult, teamResult, labelResult] = await Promise.all([
        request<{ members: Member[] }>("/members", token, organizationId),
        request<{ teams: Team[] }>("/teams", token, organizationId),
        request<{ labels: Label[] }>("/labels", token, organizationId),
      ]);
      setMembers(memberResult.members);
      setTeams(teamResult.teams);
      setLabels(labelResult.labels);
      if (canManageMembers) {
        const invitationResult = await request<{ invitations: Invitation[] }>("/invitations", token, organizationId);
        setInvitations(invitationResult.invitations);
      } else {
        setInvitations([]);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load workspace settings.");
    }
  }

  useEffect(() => {
    if (!token || !organizationId) return;
    const socket = io(API, { auth: { token }, withCredentials: true });
    socket.on("connect", () => socket.emit("workspace:join", organizationId));
    socket.on("workspace:changed", () => { void reload(); });
    socket.on("workspace:error", (payload: { error?: string }) => {
      if (payload.error) setError(payload.error);
    });
    return () => { socket.disconnect(); };
  }, [organizationId, reload, token]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`${API}/api/auth/refresh`, { method: "POST", credentials: "include" });
        if (!response.ok) {
          await signOut();
          return;
        }
        const result = await response.json();
        setToken(result.accessToken);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not refresh your session.");
      }
    }, 12 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [signOut, token]);

  useEffect(() => {
    if (token && organizationId && projectId) {
      sessionStorage.setItem(`northstar.project.${organizationId}`, projectId);
      request<{ board: { columns: Column[] } | null }>(`/projects/${projectId}/board`, token, organizationId)
        .then((data) => setColumns(data.board?.columns ?? []))
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not load the board."));
    }
  }, [organizationId, projectId, token]);

  const visibleColumns = useMemo(() => columns.map((column) => ({
    ...column,
    tasks: column.tasks.filter((task) => {
      const matchesQuery = `${task.title} ${task.description} ${task.acceptanceCriteria} ${taskTypeLabels[task.type]}`.toLowerCase().includes(query.toLowerCase());
      const matchesType = typeFilter === "ALL" || task.type === typeFilter;
      const matchesPriority = priorityFilter === "ALL" || task.priority === priorityFilter;
      const matchesAssignee = !assigneeFilter || task.assignee?.id === assigneeFilter;
      const matchesLabel = !labelFilter || task.labels?.some(({ label }) => label.id === labelFilter);
      const dueTime = task.dueAt ? new Date(task.dueAt).getTime() : null;
      const now = Date.now();
      const matchesDue = taskFilterDue === "ALL"
        || (taskFilterDue === "NONE" && dueTime === null)
        || (taskFilterDue === "OVERDUE" && dueTime !== null && dueTime < now)
        || (taskFilterDue === "UPCOMING" && dueTime !== null && dueTime >= now && dueTime <= now + 7 * 24 * 60 * 60 * 1000);
      return matchesQuery && matchesType && matchesPriority && matchesAssignee && matchesLabel && matchesDue;
    }),
  })), [assigneeFilter, columns, labelFilter, priorityFilter, query, taskFilterDue, typeFilter]);

  const loadTaskPage = useCallback(async (cursor?: string) => {
    if (!token || !organizationId || !projectId) return;
    const requestId = ++taskListRequestId.current;
    setListLoading(true);
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (typeFilter !== "ALL") params.set("type", typeFilter);
    if (priorityFilter !== "ALL") params.set("priority", priorityFilter);
    if (assigneeFilter) params.set("assigneeId", assigneeFilter);
    if (labelFilter) params.set("labelId", labelFilter);
    if (taskFilterDue !== "ALL") params.set("due", taskFilterDue.toLowerCase());
    if (cursor) params.set("cursor", cursor);
    try {
      const result = await request<{ tasks: Task[]; nextCursor: string | null }>(
        `/projects/${projectId}/tasks?${params.toString()}`,
        token,
        organizationId,
      );
      if (requestId !== taskListRequestId.current) return;
      setListTasks((previous) => cursor ? [...previous, ...result.tasks] : result.tasks);
      setNextTaskCursor(result.nextCursor);
    } catch (reason) {
      if (requestId === taskListRequestId.current) {
        setError(reason instanceof Error ? reason.message : "Could not load tasks.");
      }
    } finally {
      if (requestId === taskListRequestId.current) setListLoading(false);
    }
  }, [assigneeFilter, labelFilter, organizationId, priorityFilter, projectId, query, taskFilterDue, token, typeFilter]);

  useEffect(() => {
    if (viewMode !== "list" || !projectId) return;
    setListTasks([]);
    setNextTaskCursor(null);
    void loadTaskPage();
    return () => { taskListRequestId.current += 1; };
  }, [listRefreshTrigger, loadTaskPage, projectId, viewMode]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    try {
      const response = await fetch(`${API}/api/auth/${authMode}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      let data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not sign in.");
      if (invitationToken) {
        if (authMode === "login") {
          const acceptance = await fetch(`${API}/api/auth/invitations/accept`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.accessToken}` },
            body: JSON.stringify({ token: invitationToken }),
          });
          const acceptanceResult = await acceptance.json();
          if (!acceptance.ok) throw new Error(acceptanceResult.error ?? "Could not accept this invitation.");
          const updatedProfile = await fetch(`${API}/api/auth/me`, {
            headers: { Authorization: `Bearer ${data.accessToken}` },
            credentials: "include",
          });
          if (!updatedProfile.ok) throw new Error("Could not load your new workspace membership.");
          const profileData = await updatedProfile.json();
          data = { ...data, organizations: profileData.organizations };
        }
        window.history.replaceState({}, "", window.location.pathname);
        setInvitationToken("");
      }
      setToken(data.accessToken);
      setUser(data.user);
      setOrganizations(data.organizations);
      const firstOrg = data.organizations[0];
      setOrganizationId(firstOrg.id);
      localStorage.setItem("northstar.organization", firstOrg.id);
      await refreshBoard(data.accessToken, firstOrg.id, "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not sign in.");
    } finally {
      setBusy(false);
      setLoading(false);
    }
  }

  async function switchOrganization(nextId: string) {
    setOrganizationId(nextId);
    setInviteUrl("");
    localStorage.setItem("northstar.organization", nextId);
    setProjectId("");
    setColumns([]);
    if (token) {
      try {
        await refreshBoard(token, nextId, "");
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not open this project space.");
      }
    }
  }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !organizationId) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    const repositoryUrl = String(values.repositoryUrl ?? "").trim();
    const techStack = String(values.techStack ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    const projectToEdit = editingProject;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ project: Project }>(
        projectToEdit ? `/projects/${projectToEdit.id}` : "/projects",
        token,
        organizationId,
        {
          method: projectToEdit ? "PATCH" : "POST",
          body: JSON.stringify({
            ...values,
            repositoryUrl: repositoryUrl || null,
            techStack,
          }),
        },
      );
      await refreshBoard(token, organizationId, result.project.id);
      setProjectId(result.project.id);
      setShowProjectForm(false);
      setEditingProject(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save project details.");
    } finally {
      setBusy(false);
    }
  }

  function editProject() {
    if (!selectedProject || !canEdit) return;
    setEditingProject(selectedProject);
    setShowProjectForm(true);
  }

  async function deleteProject() {
    if (!selectedProject || !canManageMembers || !window.confirm(`Delete "${selectedProject.name}" and all its tasks? This cannot be undone.`)) return;
    try {
      await request(`/projects/${selectedProject.id}`, token, organizationId, { method: "DELETE" });
      setSelectedTask(null);
      await refreshBoard(token, organizationId, "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete project.");
    }
  }

  async function addColumn() {
    const name = window.prompt("New column name");
    if (!name?.trim() || !projectId) return;
    try {
      await request(`/projects/${projectId}/columns`, token, organizationId, {
        method: "POST",
        body: JSON.stringify({ name: name.trim() }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add column.");
    }
  }

  async function renameColumn(column: Column) {
    const name = window.prompt("Column name", column.name);
    if (!name?.trim()) return;
    try {
      await request(`/columns/${column.id}`, token, organizationId, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not rename column.");
    }
  }

  async function renameBoard() {
    const name = window.prompt("Board name", "Main board");
    if (!name?.trim()) return;
    try {
      await request(`/projects/${projectId}/board`, token, organizationId, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not rename board.");
    }
  }

  async function deleteColumn(column: Column) {
    if (!window.confirm(`Delete "${column.name}"? It must be empty and the board must keep one column.`)) return;
    try {
      await request(`/columns/${column.id}`, token, organizationId, { method: "DELETE" });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete column.");
    }
  }

  async function reorderColumn(column: Column, direction: -1 | 1) {
    const index = columns.findIndex((item) => item.id === column.id);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= columns.length) return;
    const reordered = [...columns];
    [reordered[index], reordered[next]] = [reordered[next], reordered[index]];
    try {
      await request(`/projects/${projectId}/columns/reorder`, token, organizationId, {
        method: "POST",
        body: JSON.stringify({ columnIds: reordered.map((item) => item.id) }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reorder columns.");
    }
  }

  async function saveInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const result = await request<{ inviteUrl: string }>("/invitations", token, organizationId, {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(form.entries())),
      });
      setInviteUrl(result.inviteUrl);
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create an invitation.");
    }
  }

  async function revokeInvitation(invitationId: string) {
    try {
      await request(`/invitations/${invitationId}`, token, organizationId, { method: "DELETE" });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not revoke invitation.");
    }
  }

  async function changeMemberRole(member: Member, role: string) {
    try {
      await request(`/members/${member.id}/role`, token, organizationId, { method: "PATCH", body: JSON.stringify({ role }) });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not change member role.");
    }
  }

  async function removeMember(member: Member) {
    if (!window.confirm(`Remove ${member.user.name} from this workspace?`)) return;
    try {
      await request(`/members/${member.id}`, token, organizationId, { method: "DELETE" });
      await loadWorkspaceSettings();
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove member.");
    }
  }

  async function createTeam() {
    const name = window.prompt("Team name");
    if (!name?.trim()) return;
    try {
      await request("/teams", token, organizationId, { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create team.");
    }
  }

  async function deleteTeam(team: Team) {
    if (!window.confirm(`Delete the ${team.name} team?`)) return;
    try {
      await request(`/teams/${team.id}`, token, organizationId, { method: "DELETE" });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete team.");
    }
  }

  async function renameTeam(team: Team) {
    const name = window.prompt("Team name", team.name);
    if (!name?.trim()) return;
    try {
      await request(`/teams/${team.id}`, token, organizationId, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not rename team.");
    }
  }

  async function addTeamMember(teamId: string, userId: string) {
    if (!userId) return;
    try {
      await request(`/teams/${teamId}/members`, token, organizationId, { method: "POST", body: JSON.stringify({ userId }) });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add team member.");
    }
  }

  async function removeTeamMember(teamId: string, userId: string) {
    try {
      await request(`/teams/${teamId}/members/${userId}`, token, organizationId, { method: "DELETE" });
      await loadWorkspaceSettings();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove team member.");
    }
  }

  async function createLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const formElement = event.currentTarget;
      await request("/labels", token, organizationId, {
        method: "POST",
        body: JSON.stringify({ ...Object.fromEntries(form.entries()), color: "#8b7ce8" }),
      });
      await loadWorkspaceSettings();
      formElement.reset();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create label.");
    }
  }

  async function deleteLabel(label: Label) {
    if (!window.confirm(`Delete the "${label.name}" label from all tasks?`)) return;
    try {
      await request(`/labels/${label.id}`, token, organizationId, { method: "DELETE" });
      await loadWorkspaceSettings();
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete label.");
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    const dueDate = String(values.dueDate ?? "");
    const payload = {
      ...values,
      dueAt: dueDate ? new Date(`${dueDate}T23:59:59`).toISOString() : null,
      pullRequestUrl: String(values.pullRequestUrl ?? "").trim() || null,
      assigneeId: values.assigneeId || null,
      labelIds: form.getAll("labelIds").map(String),
    };
    setBusy(true);
    setError("");
    try {
      await request(`/projects/${projectId}/tasks`, token, organizationId, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await reload();
      setShowTaskForm(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create task.");
    } finally {
      setBusy(false);
    }
  }

  async function moveTask(task: Task, nextColumn: Column, position?: number) {
    const nextPosition = position ?? columns.find((column) => column.id === nextColumn.id)?.tasks.length ?? 0;
    try {
      await request(`/tasks/${task.id}/move`, token, organizationId, {
        method: "POST",
        body: JSON.stringify({ columnId: nextColumn.id, position: nextPosition }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not move task.");
    }
  }

  async function openTask(task: Task) {
    setSelectedTask(task);
    setEditingTask(false);
    setTaskComments([]);
    setTaskAttachments([]);
    try {
      const [comments, attachments] = await Promise.all([
        request<{ comments: Comment[] }>(`/tasks/${task.id}/comments`, token, organizationId),
        request<{ attachments: Attachment[] }>(`/tasks/${task.id}/attachments`, token, organizationId),
      ]);
      setTaskComments(comments.comments);
      setTaskAttachments(attachments.attachments);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load comments.");
    }
  }

  async function uploadAttachment(file: File) {
    if (!selectedTask) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Files must be 5 MB or smaller.");
      return;
    }
    const formData = new FormData();
    formData.set("file", file);
    try {
      const response = await fetch(`${API}/api/tasks/${selectedTask.id}/attachments`, {
        method: "POST",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}`, "X-Organization-Id": organizationId },
        body: formData,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not upload this file.");
      setTaskAttachments((previous) => [body.attachment, ...previous]);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not upload this file.");
    }
  }

  async function downloadAttachment(attachment: Attachment) {
    if (!selectedTask) return;
    try {
      const response = await fetch(`${API}/api/tasks/${selectedTask.id}/attachments/${attachment.id}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}`, "X-Organization-Id": organizationId },
      });
      if (!response.ok) throw new Error("Could not download this file.");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = attachment.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not download this file.");
    }
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTask) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const mentionIds = form.getAll("mentionIds").map(String);
    try {
      const result = await request<{ comment: Comment }>(`/tasks/${selectedTask.id}/comments`, token, organizationId, {
        method: "POST",
        body: JSON.stringify({ body: form.get("body"), mentionIds }),
      });
      setTaskComments((previous) => [...previous, result.comment]);
      formElement.reset();
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add comment.");
    }
  }

  async function saveComment(event: FormEvent<HTMLFormElement>, comment: Comment) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const result = await request<{ comment: Comment }>(`/comments/${comment.id}`, token, organizationId, {
        method: "PATCH",
        body: JSON.stringify({ body: form.get("body"), mentionIds: form.getAll("mentionIds").map(String) }),
      });
      setTaskComments((previous) => previous.map((item) => item.id === comment.id ? result.comment : item));
      setEditingCommentId("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update comment.");
    }
  }

  async function deleteComment(comment: Comment) {
    if (!window.confirm("Delete this comment?")) return;
    try {
      await request(`/comments/${comment.id}`, token, organizationId, { method: "DELETE" });
      setTaskComments((previous) => previous.filter((item) => item.id !== comment.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete comment.");
    }
  }

  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTask) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    const dueDate = String(values.dueDate ?? "");
    const payload = {
      ...values,
      dueAt: dueDate ? new Date(`${dueDate}T23:59:59`).toISOString() : null,
      pullRequestUrl: String(values.pullRequestUrl ?? "").trim() || null,
      assigneeId: values.assigneeId || null,
      labelIds: form.getAll("labelIds").map(String),
    };
    try {
      const result = await request<{ task: Task }>(`/tasks/${selectedTask.id}`, token, organizationId, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setSelectedTask(result.task);
      setEditingTask(false);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update task.");
    }
  }

  async function deleteTask(task: Task) {
    if (!window.confirm(`Delete "${task.title}"? This cannot be undone.`)) return;
    try {
      await request(`/tasks/${task.id}`, token, organizationId, { method: "DELETE" });
      setSelectedTask(null);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete task.");
    }
  }

  if (loading) return <main className="loading-screen"><div className="brand-mark">n</div><span>Opening your projects…</span></main>;

  if (!user) {
    return (
      <main className="auth-page">
        <div className="auth-aside">
          <div className="brand brand-light"><span className="brand-mark">n</span><span>northstar</span></div>
          <div className="auth-quote">
            <div className="quote-stars">✳</div>
            <h1>Great software starts with a clear path from idea to release.</h1>
            <p>One calm place for developers to plan, build, and ship together.</p>
            <div className="quote-bottom"><span className="avatar avatar-lavender">AM</span><span><b>Alex Morgan</b><small>Developer · Northstar Studio</small></span></div>
          </div>
          <span className="aside-foot">A little more clarity, every day.</span>
        </div>
        <section className="auth-panel">
          <div className="auth-card">
            <div className="brand brand-mobile"><span className="brand-mark">n</span><span>northstar</span></div>
            <div className="eyebrow">{authMode === "login" ? "WELCOME BACK" : "GET STARTED"}</div>
            <h2>{authMode === "login" ? "Sign in to your projects" : "Create your developer account"}</h2>
            <p className="muted">{authMode === "login" ? "Pick up where you left off and keep shipping." : "Set up your first project and give your ideas a place to grow."}</p>
            <form className="stack-form" onSubmit={submitAuth}>
              {authMode === "register" && <label>Your name<input name="name" autoComplete="name" placeholder="Jordan Lee" required minLength={2} maxLength={80} /></label>}
              <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@company.com" required /></label>
              {authMode === "register" && !invitationToken && <><label>First project name<input name="projectName" placeholder="Developer portfolio" required minLength={2} maxLength={100} /></label><label>What are you building?<textarea name="projectDescription" rows={2} placeholder="A short overview of your app, library, or product." maxLength={1000} /></label></>}
              {authMode === "register" && invitationToken && <><input type="hidden" name="invitationToken" value={invitationToken} /><p className="muted">You are joining a developer project space by invitation.</p></>}
              <label>Password<input name="password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} placeholder={authMode === "register" ? "At least 10 characters" : "Enter your password"} required minLength={authMode === "register" ? 10 : 1} maxLength={128} /></label>
              {error && <div className="error-banner" role="alert">{error}</div>}
              <button className="button button-primary button-wide" disabled={busy}>{busy ? "One moment…" : authMode === "login" ? "Sign in" : "Create account & project"}<span>→</span></button>
            </form>
            <div className="auth-switch">{authMode === "login" ? "New to Northstar?" : "Already have an account?"} <button onClick={() => { setError(""); setAuthMode(authMode === "login" ? "register" : "login"); }}>{authMode === "login" ? "Create an account" : "Sign in"}</button></div>
            <div className="auth-trust"><span>✦</span> Your projects stay private to your developer space.</div>
          </div>
        </section>
      </main>
    );
  }

  const selectedProject = projects.find((project) => project.id === projectId);
  const allTasks = columns.flatMap((column) => column.tasks);
  const totalTasks = allTasks.length;
  const doneColumn = columns.find((column) => column.name.toLowerCase() === "done");
  const doneTasks = doneColumn?.tasks.length ?? 0;
  const openTasks = allTasks.filter((task) => task.columnId !== doneColumn?.id);
  const overdueTaskIds = new Set(openTasks.filter((task) => isTaskOverdue(task, doneColumn?.id)).map((task) => task.id));
  const overdueTasks = overdueTaskIds.size;
  const progress = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand sidebar-brand"><span className="brand-mark">n</span><span>northstar</span><span className="workspace-badge">BETA</span></div>
        <div className="workspace-switcher">
          <span className="workspace-icon">{activeOrganization?.name?.slice(0, 1).toUpperCase() ?? "W"}</span>
          <span className="workspace-names"><b>{activeOrganization?.name ?? "Project space"}</b><small>Your developer space</small></span>
          {organizations.length > 1 ? <><span className="chevron">⌄</span><select className="workspace-select" aria-label="Switch project space" value={organizationId} onChange={(event) => void switchOrganization(event.target.value)}>{organizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}</select></> : <span className="chevron">⌄</span>}
        </div>
        <div className="side-label">DEVELOPER SPACE</div>
        <nav className="side-nav">
          <button className="nav-item active"><span className="nav-icon">▦</span> Projects <span className="nav-count">{projects.length}</span></button>
          <button className="nav-item" onClick={() => setShowActivity(true)}><span className="nav-icon">◷</span> Activity</button>
          <button className="nav-item" onClick={() => { setShowWorkspaceSettings(true); void loadWorkspaceSettings(); }}><span className="nav-icon">♙</span> Developers & teams</button>
        </nav>
        <div className="project-heading"><span className="side-label">YOUR PROJECTS</span>{canEdit && <button className="icon-button" aria-label="Create project" onClick={() => setShowProjectForm(true)}>＋</button>}</div>
        <div className="project-list">
          {projects.map((project) => <button key={project.id} className={`project-link ${project.id === projectId ? "selected" : ""}`} onClick={() => setProjectId(project.id)}><i style={{ background: project.color }} />{project.name}<span>{project._count.tasks}</span></button>)}
          {!projects.length && <p className="empty-sidebar">Your next project starts here.</p>}
        </div>
        <div className="sidebar-bottom">
          <div className="plan-card"><div className="plan-card-top"><span>✦</span><b>Make room for good work</b></div><p>Keep projects moving, one clear next step at a time.</p><div className="progress-track"><span style={{ width: `${progress}%` }} /></div><small>{progress}% of tasks complete</small></div>
          <div className="profile-button"><span className="avatar avatar-indigo">{initials(user.name)}</span><span className="profile-copy"><b>{user.name}</b><small>{user.email}</small></span><button className="logout-button" aria-label="Sign out" onClick={() => void signOut()}>↗</button></div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Projects</span><b>/</b><strong>{selectedProject?.name ?? "Your projects"}</strong></div>
          <div className="top-actions">
            <label className="search-box"><span>⌕</span><input ref={searchInput} aria-label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks..." /><kbd>Ctrl K</kbd></label>
            <button className={`icon-button activity-button ${showActivity ? "toggled" : ""}`} aria-label="View activity" onClick={() => setShowActivity(!showActivity)}>◷<i /></button>
            <div className="avatar avatar-indigo top-avatar" title={user.name}>{initials(user.name)}</div>
          </div>
        </header>
        <div className="content">
          {error && <div className="toast-error" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}
          {!selectedProject ? (
            <div className="welcome-panel"><div className="welcome-spark">✳</div><p className="eyebrow">BUILT FOR DEVELOPERS</p><h1>Start with one good project.</h1><p>Create a project to plan features, track issues, and keep your next release moving.</p>{canEdit && <button className="button button-primary" onClick={() => setShowProjectForm(true)}>Create a project <span>→</span></button>}</div>
          ) : (
            <>
              <div className="project-overview">
                <div>
                  <div className="project-kicker"><span className="project-color" style={{ background: selectedProject.color }} /> DEVELOPER PROJECT</div>
                  <h1>{selectedProject.name}</h1>
                  <p>{selectedProject.description || "A shared place to build, review, and ship software."}</p>
                  <div className="project-tech-meta">
                    {selectedProject.repositoryUrl && <a href={selectedProject.repositoryUrl} target="_blank" rel="noreferrer">Open repository ↗</a>}
                    {selectedProject.techStack.map((technology) => <span className="tech-tag" key={technology}>{technology}</span>)}
                  </div>
                </div>
                <div className="project-overview-actions">
                  <div className="member-stack" aria-label={`${members.length} developers in this project space`}>
                    {members.slice(0, 4).map((member, index) => <span className={`avatar mini-avatar ${index % 2 ? "avatar-lavender" : "avatar-peach"}`} key={member.user.id} title={member.user.name}>{initials(member.user.name)}</span>)}
                    {members.length > 4 && <span className="member-overflow">+{members.length - 4}</span>}
                  </div>
                  <button className="button button-primary" disabled={!canEdit} onClick={() => setShowTaskForm(true)}><span className="plus">＋</span> Add task</button>
                  {canEdit && <button className="icon-button more-button" aria-label="Edit project" onClick={() => void editProject()}>✎</button>}
                  {canManageMembers && <button className="icon-button more-button" aria-label="Delete project" onClick={() => void deleteProject()}>⌫</button>}
                </div>
              </div>
              <section className="project-stats" aria-label="Project summary">
                <article className="stat-card">
                  <div className="stat-card-heading"><span>WORK ITEMS</span><span className="stat-icon">▤</span></div>
                  <strong>{totalTasks}</strong>
                  <small>Across {columns.length} board columns</small>
                </article>
                <article className="stat-card">
                  <div className="stat-card-heading"><span>OPEN WORK</span><span className="stat-icon stat-icon-active">↗</span></div>
                  <strong>{openTasks.length}</strong>
                  <small>Still moving toward done</small>
                </article>
                <article className="stat-card">
                  <div className="stat-card-heading"><span>OVERDUE</span><span className="stat-icon stat-icon-overdue">◷</span></div>
                  <strong>{overdueTasks}</strong>
                  <small>{overdueTasks === 1 ? "Needs attention" : "Items need attention"}</small>
                </article>
                <article className="stat-card">
                  <div className="stat-card-heading"><span>COMPLETION</span><span className="stat-icon stat-icon-complete">✓</span></div>
                  <strong>{progress}%</strong>
                  <div className="stat-progress" role="progressbar" aria-label="Project completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
                </article>
              </section>
              <div className="board-toolbar">
                <div className="view-tabs"><button className={`view-tab ${viewMode === "board" ? "active" : ""}`} onClick={() => setViewMode("board")}><span>▤</span> Board</button><button className={`view-tab ${viewMode === "list" ? "active" : ""}`} onClick={() => setViewMode("list")}><span>☷</span> List</button><button className="view-tab" onClick={() => setShowActivity(true)}><span>◷</span> Activity</button>{canEdit && <button className="view-tab" onClick={() => void renameBoard()}>Rename board</button>}</div>
                <div className="toolbar-right">
                  <span className="board-total">{viewMode === "board" ? totalTasks : listTasks.length} tasks</span>
                  <label className="filter-control"><select aria-label="Filter by work type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="ALL">All work types</option><option value="FEATURE">Features</option><option value="BUG">Bugs</option><option value="CHORE">Chores</option><option value="DOCS">Docs</option><option value="SPIKE">Spikes</option></select></label>
                  <label className="filter-control"><span>☷</span><select aria-label="Filter by priority" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}><option value="ALL">All priorities</option><option value="URGENT">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select></label>
                  <label className="filter-control"><select aria-label="Filter by assignee" value={assigneeFilter} onChange={(event) => setAssigneeFilter(event.target.value)}><option value="">All assignees</option>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label>
                  <label className="filter-control"><select aria-label="Filter by label" value={labelFilter} onChange={(event) => setLabelFilter(event.target.value)}><option value="">All labels</option>{labels.map((label) => <option key={label.id} value={label.id}>{label.name}</option>)}</select></label>
                  <label className="filter-control"><select aria-label="Filter by due date" value={taskFilterDue} onChange={(event) => setTaskFilterDue(event.target.value)}><option value="ALL">All due dates</option><option value="OVERDUE">Overdue</option><option value="UPCOMING">Due in 7 days</option><option value="NONE">No due date</option></select></label>
                </div>
              </div>
              {viewMode === "board" ? <div className="board-scroll">
                <div className="board-grid">
                  {visibleColumns.map((column) => <section key={column.id} className="board-column" aria-label={`${column.name}, ${column.tasks.length} tasks`}>
                    <div className="column-heading"><span className={`column-dot dot-${column.name.toLowerCase().replace(/\s+/g, "-")}`} /><h2>{column.name}</h2><span className="column-count">{column.tasks.length}</span>{canEdit && <div className="column-more-actions"><button className="column-more" aria-label={`Rename ${column.name}`} onClick={() => void renameColumn(column)}>✎</button><button className="column-more" aria-label={`Move ${column.name} left`} onClick={() => void reorderColumn(column, -1)}>‹</button><button className="column-more" aria-label={`Move ${column.name} right`} onClick={() => void reorderColumn(column, 1)}>›</button><button className="column-more" aria-label={`Delete ${column.name}`} onClick={() => void deleteColumn(column)}>×</button></div>}</div>
                    <div className="task-list" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { if (event.target === event.currentTarget && draggedTask) { void moveTask(draggedTask, column); setDraggedTask(null); } }}>
                      {column.tasks.map((task, taskIndex) => <article className={`task-card ${draggedTask?.id === task.id ? "is-dragging" : ""}`} key={task.id} tabIndex={0} draggable={canEdit} onDragStart={(event) => { setDraggedTask(task); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", task.id); }} onDragEnd={() => setDraggedTask(null)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const position = columns.find((item) => item.id === column.id)?.tasks.findIndex((item) => item.id === task.id) ?? taskIndex; if (draggedTask && draggedTask.id !== task.id) void moveTask(draggedTask, column, position); setDraggedTask(null); }} onClick={() => void openTask(task)} onKeyDown={(event) => { if ((event.key === "Enter" || event.key === " ") && event.target === event.currentTarget) { event.preventDefault(); void openTask(task); } }}>
                        <div className="task-card-top"><span className={`task-type task-type-${task.type.toLowerCase()}`}>{taskTypeLabels[task.type]}</span><span className={`priority priority-${task.priority.toLowerCase()}`}><i />{task.priority.toLowerCase()}</span><button className="task-menu" aria-label={`Open ${task.title}`}>···</button></div>
                        <h3>{task.title}</h3>
                        {task.description && <p className="task-description">{task.description}</p>}
                        {task.acceptanceCriteria && <p className="task-criteria"><b>Done when:</b> {task.acceptanceCriteria}</p>}
                        {task.pullRequestUrl && <a className="task-pr-link" href={task.pullRequestUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>Open pull request / merge request ↗</a>}
                        <div className="task-meta">
                          {task.dueAt ? <span className={overdueTaskIds.has(task.id) ? "due-date due-date-overdue" : "due-date"}>◷ {prettyDate(task.dueAt)}{overdueTaskIds.has(task.id) ? " · overdue" : ""}</span> : <span />}
                          <span className="task-meta-right">{task._count?.comments ? <span className="comment-count">▤ {task._count.comments}</span> : null}{task.assignee && <span className="avatar task-avatar avatar-lavender" title={task.assignee.name}>{initials(task.assignee.name)}</span>}</span>
                        </div>
                        {task.labels?.length ? <div className="task-labels">{task.labels.map(({ label }) => <span className="task-label" key={label.id} style={{ borderColor: label.color, color: label.color }}>{label.name}</span>)}</div> : null}
                        {canEdit && <div className="card-move-actions" onClick={(event) => event.stopPropagation()}>{columns.filter((target) => target.id !== column.id).map((target) => <button key={target.id} onClick={() => void moveTask(task, target)} title={`Move to ${target.name}`}>→ {target.name}</button>)}</div>}
                      </article>)}
                      {!column.tasks.length && <div className="column-empty">{query || typeFilter !== "ALL" || priorityFilter !== "ALL" || assigneeFilter || labelFilter || taskFilterDue !== "ALL" ? "No matching tasks" : "Nothing here yet"}</div>}
                    </div>
                    {canEdit && <button className="add-task-inline" onClick={() => setShowTaskForm(true)}>＋ Add a task</button>}
                  </section>)}
                  {canEdit && <button className="add-column-button" title="Add a column" onClick={() => void addColumn()}>＋</button>}
                </div>
              </div> : <div className="task-table-wrap"><table className="task-table"><thead><tr><th>Task</th><th>Type</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Due</th><th>Labels</th></tr></thead><tbody>{listTasks.map((task) => <tr key={task.id} tabIndex={0} onClick={() => void openTask(task)} onKeyDown={(event) => { if (event.key === "Enter") void openTask(task); }}><td><b>{task.title}</b><small>{task.description}</small></td><td><span className={`task-type task-type-${task.type.toLowerCase()}`}>{taskTypeLabels[task.type]}</span></td><td>{task.column?.name ?? "—"}</td><td><span className={`priority priority-${task.priority.toLowerCase()}`}>{task.priority.toLowerCase()}</span></td><td>{task.assignee?.name ?? "Unassigned"}</td><td>{task.dueAt ? <span className={overdueTaskIds.has(task.id) ? "due-date due-date-overdue" : "due-date"}>{prettyDate(task.dueAt)}{overdueTaskIds.has(task.id) ? " · overdue" : ""}</span> : "—"}</td><td>{task.labels?.map(({ label }) => label.name).join(", ") || "—"}</td></tr>)}</tbody></table>{listLoading && <p className="muted list-footer">Loading tasks…</p>}{!listLoading && !listTasks.length && <p className="muted list-footer">No tasks match these filters.</p>}{nextTaskCursor && <button className="button button-quiet list-footer" disabled={listLoading} onClick={() => void loadTaskPage(nextTaskCursor)}>Load more</button>}</div>}
            </>
          )}
        </div>
        {showActivity && <aside className="activity-drawer"><div className="drawer-heading"><div><p className="eyebrow">WHAT'S MOVING</p><h2>Recent activity</h2></div><button className="icon-button" onClick={() => setShowActivity(false)} aria-label="Close activity">×</button></div><div className="activity-list">{activities.map((activity) => <div className="activity-row" key={activity.id}><span className="activity-dot" /><div><p><b>{activity.action}</b> {activity.entityType}{activity.details.title ? ` · ${activity.details.title}` : ""}</p><small>{new Date(activity.createdAt).toLocaleString()}</small></div></div>)}{!activities.length && <p className="muted">Activity will show up here as your team works.</p>}</div></aside>}
      </section>

      {showWorkspaceSettings && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setShowWorkspaceSettings(false)}><section className="modal workspace-settings-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-settings-title"><button className="modal-close" onClick={() => setShowWorkspaceSettings(false)} aria-label="Close dialog">×</button><div className="eyebrow">WORKSPACE</div><h2 id="workspace-settings-title">People, teams & labels</h2><div className="settings-section"><h3>Members <span>{members.length}</span></h3><div className="settings-list">{members.map((member) => <div className="settings-row" key={member.id}><span className="avatar task-avatar avatar-lavender">{initials(member.user.name)}</span><span className="settings-row-copy"><b>{member.user.name}</b><small>{member.user.email}</small></span><span>{member.role}</span>{canManageMembers && member.role !== "OWNER" && <><select aria-label={`Role for ${member.user.name}`} value={member.role} onChange={(event) => void changeMemberRole(member, event.target.value)}><option value="MEMBER">Member</option><option value="VIEWER">Viewer</option>{activeOrganization?.role === "OWNER" && <option value="ADMIN">Admin</option>}</select><button className="button button-quiet" onClick={() => void removeMember(member)}>Remove</button></>}</div>)}{!members.length && <p className="muted">No members found.</p>}</div></div>{canManageMembers && <div className="settings-section"><h3>Invite a member</h3><form className="inline-form" onSubmit={saveInvitation}><input name="email" type="email" placeholder="name@company.com" required /><select name="role" defaultValue="MEMBER"><option value="MEMBER">Member</option><option value="VIEWER">Viewer</option>{activeOrganization?.role === "OWNER" && <option value="ADMIN">Admin</option>}</select><button className="button button-primary">Create invite link</button></form>{inviteUrl && <div className="invite-link"><input aria-label="Invitation link" readOnly value={inviteUrl} /><button className="button button-quiet" onClick={() => void navigator.clipboard.writeText(inviteUrl).catch(() => setError("Could not copy invitation link."))}>Copy link</button></div>}<div className="settings-list">{invitations.map((invitation) => <div className="settings-row" key={invitation.id}><span className="settings-row-copy"><b>{invitation.email}</b><small>Expires {prettyDate(invitation.expiresAt)} · {invitation.role}</small></span><button className="button button-quiet" onClick={() => void revokeInvitation(invitation.id)}>Revoke</button></div>)}</div><p className="muted">Invitation links are shown once and are not emailed automatically.</p></div>}<div className="settings-section"><div className="settings-section-heading"><h3>Teams <span>{teams.length}</span></h3>{canEdit && <button className="button button-quiet" onClick={() => void createTeam()}>＋ Add team</button>}</div>{teams.map((team) => <div className="team-row" key={team.id}><div className="settings-section-heading"><b>{team.name}</b>{canEdit && <button className="button button-quiet" onClick={() => void renameTeam(team)}>Rename</button>}{canManageMembers && <button className="button button-quiet" onClick={() => void deleteTeam(team)}>Delete</button>}</div><div className="team-members">{team.members.map(({ user: teamUser }) => <span className="team-member-chip" key={teamUser.id}>{teamUser.name}{canManageMembers && <button aria-label={`Remove ${teamUser.name} from ${team.name}`} onClick={() => void removeTeamMember(team.id, teamUser.id)}>×</button>}</span>)}</div>{canManageMembers && <select aria-label={`Add member to ${team.name}`} defaultValue="" onChange={(event) => { void addTeamMember(team.id, event.target.value); event.currentTarget.value = ""; }}><option value="">Add workspace member…</option>{members.filter((member) => !team.members.some(({ user: teamUser }) => teamUser.id === member.user.id)).map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select>}</div>)}{!teams.length && <p className="muted">Create teams to organize workspace members.</p>}</div><div className="settings-section"><div className="settings-section-heading"><h3>Task labels <span>{labels.length}</span></h3></div>{canEdit && <form className="inline-form" onSubmit={createLabel}><input name="name" placeholder="Label name" required maxLength={40} /><button className="button button-primary">Add label</button></form>}<div className="team-members">{labels.map((label) => <span className="task-label" key={label.id} style={{ borderColor: label.color, color: label.color }}>{label.name}{canEdit && <button aria-label={`Delete ${label.name} label`} onClick={() => void deleteLabel(label)}>×</button>}</span>)}</div></div><div className="modal-actions"><button className="button button-quiet" onClick={() => setShowWorkspaceSettings(false)}>Close</button></div></section></div>}

      {showTaskForm && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setShowTaskForm(false)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="task-modal-title"><button className="modal-close" onClick={() => setShowTaskForm(false)} aria-label="Close dialog">×</button><div className="eyebrow">A NEW NEXT STEP</div><h2 id="task-modal-title">Add work to the team backlog</h2><p className="muted">Capture the change, bug, or technical investment your team needs to deliver.</p><form className="stack-form" onSubmit={createTask}><label>Work item<input name="title" placeholder="What needs to get done?" required maxLength={180} autoFocus /></label><label>Type<select name="type" defaultValue="FEATURE"><option value="FEATURE">Feature</option><option value="BUG">Bug</option><option value="CHORE">Chore</option><option value="DOCS">Documentation</option><option value="SPIKE">Technical investigation</option></select></label><label>Description<textarea name="description" rows={3} placeholder="Context, technical notes, and relevant behavior." maxLength={5000} /></label><label>Acceptance criteria<textarea name="acceptanceCriteria" rows={2} placeholder="What must be true before this work is done?" maxLength={2000} /></label><label>Pull request / merge request URL<input name="pullRequestUrl" type="url" placeholder="https://github.com/company/repository/pull/123" /></label><label>Board column<select name="columnId" defaultValue={columns[0]?.id}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label><label>Priority<select name="priority" defaultValue="MEDIUM"><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label><label>Assignee<select name="assigneeId" defaultValue=""><option value="">Unassigned</option>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label><label>Due date<input type="date" name="dueDate" /></label>{labels.length > 0 && <fieldset className="choice-list"><legend>Labels</legend>{labels.map((label) => <label key={label.id}><input type="checkbox" name="labelIds" value={label.id} />{label.name}</label>)}</fieldset>}<div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setShowTaskForm(false)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Adding…" : "Add work item"}</button></div></form></section></div>}
      {showProjectForm && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setShowProjectForm(false); setEditingProject(null); } }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="project-modal-title"><button className="modal-close" onClick={() => { setShowProjectForm(false); setEditingProject(null); }} aria-label="Close dialog">×</button><div className="eyebrow">SOFTWARE DELIVERY</div><h2 id="project-modal-title">{editingProject ? "Edit technical project" : "Set up a technical project"}</h2><p className="muted">Give the team the repository and stack context they need to collaborate.</p><form className="stack-form" onSubmit={createProject}><label>Project name<input name="name" defaultValue={editingProject?.name ?? ""} placeholder="Platform API" required minLength={2} maxLength={100} autoFocus /></label><label>Project goal / description<textarea name="description" rows={3} defaultValue={editingProject?.description ?? ""} placeholder="What is the team building and why?" maxLength={1000} /></label><label>Repository URL<input name="repositoryUrl" type="url" defaultValue={editingProject?.repositoryUrl ?? ""} placeholder="https://github.com/company/repository" /></label><label>Technology stack<input name="techStack" defaultValue={editingProject?.techStack.join(", ") ?? ""} placeholder="TypeScript, PostgreSQL, Docker" /><small>Separate technologies with commas.</small></label><input type="hidden" name="color" value={editingProject?.color ?? "#635bff"} /><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => { setShowProjectForm(false); setEditingProject(null); }}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Saving…" : editingProject ? "Save project" : "Create project"}</button></div></form></section></div>}
      {selectedTask && (
        <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedTask(null)}>
          <section className="modal task-detail-modal" role="dialog" aria-modal="true" aria-labelledby="task-detail-title">
            <button className="modal-close" onClick={() => { setSelectedTask(null); setEditingTask(false); }} aria-label="Close dialog">×</button>
            {editingTask ? (
              <>
                <div className="eyebrow">KEEP IT MOVING</div>
                <h2 id="task-detail-title">Edit work item</h2>
                <form className="stack-form" onSubmit={saveTask}>
                  <label>Title<input name="title" defaultValue={selectedTask.title} required maxLength={180} /></label>
                  <label>Type<select name="type" defaultValue={selectedTask.type}><option value="FEATURE">Feature</option><option value="BUG">Bug</option><option value="CHORE">Chore</option><option value="DOCS">Documentation</option><option value="SPIKE">Technical investigation</option></select></label>
                  <label>Description<textarea name="description" rows={3} defaultValue={selectedTask.description} maxLength={5000} /></label>
                  <label>Acceptance criteria<textarea name="acceptanceCriteria" rows={2} defaultValue={selectedTask.acceptanceCriteria} maxLength={2000} /></label>
                  <label>Pull request / merge request URL<input name="pullRequestUrl" type="url" defaultValue={selectedTask.pullRequestUrl ?? ""} placeholder="https://github.com/company/repository/pull/123" /></label>
                  <label>Priority<select name="priority" defaultValue={selectedTask.priority}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label>
                  <label>Assignee<select name="assigneeId" defaultValue={selectedTask.assignee?.id ?? ""}><option value="">Unassigned</option>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label>
                  <label>Due date<input type="date" name="dueDate" defaultValue={dateInputValue(selectedTask.dueAt)} /></label>
                  {labels.length > 0 && <fieldset className="choice-list"><legend>Labels</legend>{labels.map((label) => <label key={label.id}><input type="checkbox" name="labelIds" value={label.id} defaultChecked={selectedTask.labels?.some((item) => item.label.id === label.id)} />{label.name}</label>)}</fieldset>}
                  <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setEditingTask(false)}>Cancel</button><button className="button button-primary">Save changes</button></div>
                </form>
              </>
            ) : (
              <>
                <div className="task-detail-type-row">
                  <span className={`task-type task-type-${selectedTask.type.toLowerCase()}`}>{taskTypeLabels[selectedTask.type]}</span>
                  <span className={`priority priority-${selectedTask.priority.toLowerCase()}`}><i />{selectedTask.priority.toLowerCase()}</span>
                </div>
                <h2 id="task-detail-title">{selectedTask.title}</h2>
                <p className="task-detail-description">{selectedTask.description || "No technical notes yet."}</p>
                {selectedTask.acceptanceCriteria && <div className="detail-section"><h3>Acceptance criteria</h3><p className="task-detail-description">{selectedTask.acceptanceCriteria}</p></div>}
                {selectedTask.pullRequestUrl && <a className="task-detail-pr" href={selectedTask.pullRequestUrl} target="_blank" rel="noreferrer">Open pull request / merge request ↗</a>}
                {canEdit && <button className="button button-quiet task-edit-button" onClick={() => setEditingTask(true)}>Edit work item</button>}
                <div className="detail-section">
                  <h3>Files <span>{taskAttachments.length}</span></h3>
                  <div className="attachment-list">{taskAttachments.map((attachment) => <button className="attachment-item" key={attachment.id} onClick={() => void downloadAttachment(attachment)}><span className="attachment-icon">↧</span><span><b>{attachment.name}</b><small>{Math.max(1, Math.round(attachment.size / 1024))} KB · {new Date(attachment.createdAt).toLocaleDateString()}</small></span><span className="attachment-download">Download</span></button>)}{!taskAttachments.length && <p className="muted attachment-empty">No files attached.</p>}</div>
                  {canEdit && <label className="upload-button">＋ Attach a file<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadAttachment(file); event.currentTarget.value = ""; }} /></label>}
                </div>
                <div className="detail-section">
                  <h3>Comments <span>{taskComments.length}</span></h3>
                  <div className="comment-list">{taskComments.map((comment) => <div className="comment-row" key={comment.id}><span className="avatar comment-avatar avatar-lavender">{initials(comment.author.name)}</span><div className="comment-content"><b>{comment.author.name}</b><small>{new Date(comment.createdAt).toLocaleString()}</small>{editingCommentId === comment.id ? <form className="stack-form" onSubmit={(event) => void saveComment(event, comment)}><textarea name="body" defaultValue={comment.body} maxLength={4000} required rows={2} /><label>Mention members<select name="mentionIds" multiple defaultValue={comment.mentions?.map((mention) => mention.user.id) ?? []}>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setEditingCommentId("")}>Cancel</button><button className="button button-primary">Save</button></div></form> : <><p>{comment.body}</p>{comment.mentions?.length ? <small>Mentions: {comment.mentions.map((mention) => mention.user.name).join(", ")}</small> : null}{canEdit && (comment.author.id === user.id || canManageMembers) && <div className="comment-actions"><button onClick={() => setEditingCommentId(comment.id)}>Edit</button><button onClick={() => void deleteComment(comment)}>Delete</button></div>}</>}</div></div>)}{!taskComments.length && <p className="muted">Start the conversation with a helpful update.</p>}</div>
                  {canEdit && <form className="comment-form" onSubmit={addComment}><textarea name="body" placeholder="Write a technical update…" maxLength={4000} required rows={2} /><label>Mention teammates<select name="mentionIds" multiple>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label><button className="button button-primary">Send</button></form>}
                </div>
                {canEdit && <div className="delete-row"><span>Need to remove this work item?</span><button onClick={() => void deleteTask(selectedTask)}>Delete item</button></div>}
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
