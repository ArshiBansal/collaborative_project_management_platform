"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import type { TaskType } from "@project/contracts";
import type { Member, Organization, User } from "../features/auth/types";
import type { Column } from "../features/boards/types";
import type { Project } from "../features/projects/types";
import type { Attachment, Comment, Label, Task } from "../features/tasks/types";
import { CommandDialog, type CommandDialogOptions } from "../components/command-dialog";
import { ProjectBoard } from "../features/boards/project-board";
import { TaskList } from "../features/tasks/task-list";
import { WorkspaceSettingsDialog } from "../features/workspace/workspace-settings-dialog";
import { TaskDetailsDialog } from "../features/tasks/task-details-dialog";
import { API, request } from "../lib/api";
import { initials } from "../lib/format";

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
  const [success, setSuccess] = useState("");
  const [dialog, setDialog] = useState<CommandDialogOptions | null>(null);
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
  const hasActiveFilters = Boolean(
    query.trim() || typeFilter !== "ALL" || priorityFilter !== "ALL" || assigneeFilter || labelFilter || taskFilterDue !== "ALL",
  );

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
        setDialog(null);
        setShowActivity(false);
        setShowWorkspaceSettings(false);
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
      setSuccess(projectToEdit ? "Project details saved." : "Project created.");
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
    if (!selectedProject || !canManageMembers) return;
    setDialog({
      title: "Delete project",
      description: `Delete "${selectedProject.name}" and all its tasks? This cannot be undone.`,
      confirmLabel: "Delete project",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/projects/${selectedProject.id}`, token, organizationId, { method: "DELETE" });
          setSelectedTask(null);
          await refreshBoard(token, organizationId, "");
          setSuccess("Project deleted.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not delete project.");
        }
      },
    });
  }

  function addColumn() {
    if (!projectId) return;
    setDialog({
      title: "Add board column",
      description: "Create a stage that reflects how your team delivers work.",
      inputLabel: "Column name",
      confirmLabel: "Add column",
      onConfirm: async (name) => {
        if (!name) return;
        try {
          await request(`/projects/${projectId}/columns`, token, organizationId, {
            method: "POST",
            body: JSON.stringify({ name }),
          });
          await reload();
          setSuccess("Board column added.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not add column.");
        }
      },
    });
  }

  function renameColumn(column: Column) {
    setDialog({
      title: "Rename board column",
      description: "Choose a concise name your team will recognize.",
      inputLabel: "Column name",
      initialValue: column.name,
      confirmLabel: "Save name",
      onConfirm: async (name) => {
        if (!name) return;
        try {
          await request(`/columns/${column.id}`, token, organizationId, {
            method: "PATCH",
            body: JSON.stringify({ name }),
          });
          await reload();
          setSuccess("Work item moved.");
          setSuccess("Board column renamed.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not rename column.");
        }
      },
    });
  }

  function renameBoard() {
    setDialog({
      title: "Rename board",
      description: "Give this board a name that describes its workflow.",
      inputLabel: "Board name",
      initialValue: "Main board",
      confirmLabel: "Save name",
      onConfirm: async (name) => {
        if (!name || !projectId) return;
        try {
          await request(`/projects/${projectId}/board`, token, organizationId, {
            method: "PATCH",
            body: JSON.stringify({ name }),
          });
          await reload();
          setSuccess("Board renamed.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not rename board.");
        }
      },
    });
  }

  function deleteColumn(column: Column) {
    setDialog({
      title: "Delete board column",
      description: `Delete "${column.name}"? It must be empty and the board must keep at least one column.`,
      confirmLabel: "Delete column",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/columns/${column.id}`, token, organizationId, { method: "DELETE" });
          await reload();
          setSuccess("Board column deleted.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not delete column.");
        }
      },
    });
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
      setSuccess("Invitation link created.");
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
    setDialog({
      title: "Remove workspace member",
      description: `Remove ${member.user.name} from this workspace?`,
      confirmLabel: "Remove member",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/members/${member.id}`, token, organizationId, { method: "DELETE" });
          await loadWorkspaceSettings();
          await reload();
          setSuccess(`${member.user.name} was removed from the workspace.`);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not remove member.");
        }
      },
    });
  }

  function createTeam() {
    setDialog({
      title: "Create a team",
      description: "Group workspace members around an area of work.",
      inputLabel: "Team name",
      confirmLabel: "Create team",
      onConfirm: async (name) => {
        if (!name) return;
        try {
          await request("/teams", token, organizationId, { method: "POST", body: JSON.stringify({ name }) });
          await loadWorkspaceSettings();
          setSuccess("Team created.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not create team.");
        }
      },
    });
  }

  function deleteTeam(team: Team) {
    setDialog({
      title: "Delete team",
      description: `Delete the ${team.name} team?`,
      confirmLabel: "Delete team",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/teams/${team.id}`, token, organizationId, { method: "DELETE" });
          await loadWorkspaceSettings();
          setSuccess("Team deleted.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not delete team.");
        }
      },
    });
  }

  function renameTeam(team: Team) {
    setDialog({
      title: "Rename team",
      description: "Use a name that makes this group easy to identify.",
      inputLabel: "Team name",
      initialValue: team.name,
      confirmLabel: "Save name",
      onConfirm: async (name) => {
        if (!name) return;
        try {
          await request(`/teams/${team.id}`, token, organizationId, {
            method: "PATCH",
            body: JSON.stringify({ name }),
          });
          await loadWorkspaceSettings();
          setSuccess("Team renamed.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not rename team.");
        }
      },
    });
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
    setDialog({
      title: "Delete task label",
      description: `Delete "${label.name}" and remove it from all tasks?`,
      confirmLabel: "Delete label",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/labels/${label.id}`, token, organizationId, { method: "DELETE" });
          await loadWorkspaceSettings();
          await reload();
          setSuccess("Task label deleted.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not delete label.");
        }
      },
    });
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
      setSuccess("Work item created.");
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
      setSuccess("Comment added.");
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
    setDialog({
      title: "Delete comment",
      description: "This comment will be permanently removed.",
      confirmLabel: "Delete comment",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/comments/${comment.id}`, token, organizationId, { method: "DELETE" });
          setTaskComments((previous) => previous.filter((item) => item.id !== comment.id));
          setSuccess("Comment deleted.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not delete comment.");
        }
      },
    });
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
    setBusy(true);
    try {
      const result = await request<{ task: Task }>(`/tasks/${selectedTask.id}`, token, organizationId, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setSelectedTask(result.task);
      setEditingTask(false);
      await reload();
      setSuccess("Work item updated.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update task.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteTask(task: Task) {
    setDialog({
      title: "Delete work item",
      description: `Delete "${task.title}"? This cannot be undone.`,
      confirmLabel: "Delete item",
      destructive: true,
      onConfirm: async () => {
        try {
          await request(`/tasks/${task.id}`, token, organizationId, { method: "DELETE" });
          setSelectedTask(null);
          await reload();
          setSuccess("Work item deleted.");
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not delete task.");
        }
      },
    });
  }

  if (loading) return <main className="loading-screen"><div className="brand-mark">n</div><span>Opening your projects…</span></main>;

  if (!user) {
    return (
      <main className="auth-page">
        <div className="auth-aside">
          <div className="brand brand-light"><span className="brand-mark">n</span><span>northstar</span></div>
          <div className="auth-quote">
            <div className="quote-stars">✳</div>
            <h1>Turn a team's ideas into a clear path to release.</h1>
            <p>Organize software work, share progress, and keep the next step visible.</p>
            <div className="quote-bottom"><span className="avatar avatar-lavender">N</span><span><b>Northstar</b><small>Project planning for software teams</small></span></div>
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
          {success && <div className="toast-success" role="status">{success}<button onClick={() => setSuccess("")} aria-label="Dismiss success message">×</button></div>}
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
                  {hasActiveFilters && <button className="filter-clear" onClick={() => {
                    setQuery("");
                    setTypeFilter("ALL");
                    setPriorityFilter("ALL");
                    setAssigneeFilter("");
                    setLabelFilter("");
                    setTaskFilterDue("ALL");
                  }}>Clear filters</button>}
                </div>
              </div>
              {viewMode === "board" ? (
                <ProjectBoard
                  columns={visibleColumns}
                  allColumns={columns}
                  canEdit={canEdit}
                  draggedTask={draggedTask}
                  overdueTaskIds={overdueTaskIds}
                  hasActiveFilters={hasActiveFilters}
                  onDragStart={setDraggedTask}
                  onDragEnd={() => setDraggedTask(null)}
                  onMove={(task, column, position) => void moveTask(task, column, position)}
                  onOpenTask={(task) => void openTask(task)}
                  onAddTask={() => setShowTaskForm(true)}
                  onAddColumn={() => void addColumn()}
                  onRenameColumn={(column) => void renameColumn(column)}
                  onReorderColumn={(column, direction) => void reorderColumn(column, direction)}
                  onDeleteColumn={(column) => void deleteColumn(column)}
                />
              ) : (
                <TaskList
                  tasks={listTasks}
                  loading={listLoading}
                  nextCursor={nextTaskCursor}
                  isOverdue={(task) => overdueTaskIds.has(task.id)}
                  onOpenTask={(task) => void openTask(task)}
                  onLoadMore={() => { if (nextTaskCursor) void loadTaskPage(nextTaskCursor); }}
                />
              )}
            </>
          )}
        </div>
        {showActivity && <aside className="activity-drawer"><div className="drawer-heading"><div><p className="eyebrow">WHAT'S MOVING</p><h2>Recent activity</h2></div><button className="icon-button" onClick={() => setShowActivity(false)} aria-label="Close activity">×</button></div><div className="activity-list">{activities.map((activity) => <div className="activity-row" key={activity.id}><span className="activity-dot" /><div><p><b>{activity.action}</b> {activity.entityType}{activity.details.title ? ` · ${activity.details.title}` : ""}</p><small>{new Date(activity.createdAt).toLocaleString()}</small></div></div>)}{!activities.length && <p className="muted">Activity will show up here as your team works.</p>}</div></aside>}
      </section>

      {showWorkspaceSettings && (
        <WorkspaceSettingsDialog
          members={members}
          teams={teams}
          labels={labels}
          invitations={invitations}
          inviteUrl={inviteUrl}
          canEdit={canEdit}
          canManageMembers={canManageMembers}
          isOwner={activeOrganization?.role === "OWNER"}
          onClose={() => setShowWorkspaceSettings(false)}
          onSaveInvitation={(event) => void saveInvitation(event)}
          onCopyInvite={() => void navigator.clipboard.writeText(inviteUrl).catch(() => setError("Could not copy invitation link."))}
          onRevokeInvitation={(id) => void revokeInvitation(id)}
          onChangeMemberRole={(member, role) => void changeMemberRole(member, role)}
          onRemoveMember={(member) => void removeMember(member)}
          onCreateTeam={() => void createTeam()}
          onRenameTeam={(team) => void renameTeam(team)}
          onDeleteTeam={(team) => void deleteTeam(team)}
          onAddTeamMember={(teamId, userId) => void addTeamMember(teamId, userId)}
          onRemoveTeamMember={(teamId, userId) => void removeTeamMember(teamId, userId)}
          onCreateLabel={(event) => void createLabel(event)}
          onDeleteLabel={(label) => void deleteLabel(label)}
        />
      )}

      {showTaskForm && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setShowTaskForm(false)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="task-modal-title"><button className="modal-close" onClick={() => setShowTaskForm(false)} aria-label="Close dialog">×</button><div className="eyebrow">A NEW NEXT STEP</div><h2 id="task-modal-title">Add work to the team backlog</h2><p className="muted">Capture the change, bug, or technical investment your team needs to deliver.</p><form className="stack-form" onSubmit={createTask}><label>Work item<input name="title" placeholder="What needs to get done?" required maxLength={180} autoFocus /></label><label>Type<select name="type" defaultValue="FEATURE"><option value="FEATURE">Feature</option><option value="BUG">Bug</option><option value="CHORE">Chore</option><option value="DOCS">Documentation</option><option value="SPIKE">Technical investigation</option></select></label><label>Description<textarea name="description" rows={3} placeholder="Context, technical notes, and relevant behavior." maxLength={5000} /></label><label>Acceptance criteria<textarea name="acceptanceCriteria" rows={2} placeholder="What must be true before this work is done?" maxLength={2000} /></label><label>Pull request / merge request URL<input name="pullRequestUrl" type="url" placeholder="https://github.com/company/repository/pull/123" /></label><label>Board column<select name="columnId" defaultValue={columns[0]?.id}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label><label>Priority<select name="priority" defaultValue="MEDIUM"><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label><label>Assignee<select name="assigneeId" defaultValue=""><option value="">Unassigned</option>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label><label>Due date<input type="date" name="dueDate" /></label>{labels.length > 0 && <fieldset className="choice-list"><legend>Labels</legend>{labels.map((label) => <label key={label.id}><input type="checkbox" name="labelIds" value={label.id} />{label.name}</label>)}</fieldset>}<div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setShowTaskForm(false)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Adding…" : "Add work item"}</button></div></form></section></div>}
      {showProjectForm && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setShowProjectForm(false); setEditingProject(null); } }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="project-modal-title"><button className="modal-close" onClick={() => { setShowProjectForm(false); setEditingProject(null); }} aria-label="Close dialog">×</button><div className="eyebrow">SOFTWARE DELIVERY</div><h2 id="project-modal-title">{editingProject ? "Edit technical project" : "Set up a technical project"}</h2><p className="muted">Give the team the repository and stack context they need to collaborate.</p><form className="stack-form" onSubmit={createProject}><label>Project name<input name="name" defaultValue={editingProject?.name ?? ""} placeholder="Platform API" required minLength={2} maxLength={100} autoFocus /></label><label>Project goal / description<textarea name="description" rows={3} defaultValue={editingProject?.description ?? ""} placeholder="What is the team building and why?" maxLength={1000} /></label><label>Repository URL<input name="repositoryUrl" type="url" defaultValue={editingProject?.repositoryUrl ?? ""} placeholder="https://github.com/company/repository" /></label><label>Technology stack<input name="techStack" defaultValue={editingProject?.techStack.join(", ") ?? ""} placeholder="TypeScript, PostgreSQL, Docker" /><small>Separate technologies with commas.</small></label><input type="hidden" name="color" value={editingProject?.color ?? "#635bff"} /><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => { setShowProjectForm(false); setEditingProject(null); }}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Saving…" : editingProject ? "Save project" : "Create project"}</button></div></form></section></div>}
      {selectedTask && (
        <TaskDetailsDialog
          task={selectedTask}
          editing={editingTask}
          editingCommentId={editingCommentId}
          comments={taskComments}
          attachments={taskAttachments}
          members={members}
          labels={labels}
          currentUser={user}
          canEdit={canEdit}
          canManageMembers={canManageMembers}
          busy={busy}
          onClose={() => { setSelectedTask(null); setEditingTask(false); }}
          onSetEditing={setEditingTask}
          onSaveTask={(event) => void saveTask(event)}
          onUploadAttachment={(file) => void uploadAttachment(file)}
          onDownloadAttachment={(attachment) => void downloadAttachment(attachment)}
          onAddComment={(event) => void addComment(event)}
          onSaveComment={(event, comment) => void saveComment(event, comment)}
          onSetEditingComment={setEditingCommentId}
          onDeleteComment={(comment) => void deleteComment(comment)}
          onDeleteTask={(task) => void deleteTask(task)}
        />
      )}
      <CommandDialog dialog={dialog} onClose={() => setDialog(null)} />
    </main>
  );
}
