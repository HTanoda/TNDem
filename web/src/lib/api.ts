export type Status = "未着手" | "進行中" | "保留" | "完了";
export type InstructionKind = "指示" | "報告" | "メモ";
export type Importance = "高" | "中" | "低";

export interface Instruction {
  at: string;
  by: string;
  kind: InstructionKind;
  text: string;
  edited_at?: string | null;
}

export interface CaseSummary {
  id: string;
  fiscal_year: number;
  major_category: string;
  minor_category: string;
  category_order: number;
  title: string;
  status: Status;
  progress_pct: number;
  deadline: string | null;
  start_date: string | null;
  assignees: string[];
  updated_at: string;
  importance: Importance;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  content_type: string;
  uploaded_at: string;
  uploaded_by: string;
}

export interface Case extends CaseSummary {
  location: string;
  issues: string;
  memo: string;
  tags: string[];
  template_of: string | null;
  is_template: boolean;
  manual_notes: string;
  instructions: Instruction[];
  attachments: Attachment[];
  created_at: string;
  created_by: string;
  updated_by: string;
  completed_at: string | null;
}

export interface UserMaster {
  login: string;
  display: string;
  active: boolean;
  aliases: string[];
}

export interface ConfigDoc {
  categories: { major: string; minors: string[]; order: number }[];
  locations: string[];
  statuses: string[];
  tag_suggestions: string[];
  users: UserMaster[];
  holidays: string[];
  revision: number;
}

export interface MeResponse {
  username: string;
  display: string;
  version: string;
}

export interface DataDirInfo {
  current: string;
  config_bat_path: string | null;
  can_change: boolean;
}

export interface DataDirUpdateResponse {
  current: string;
  new_path: string;
  config_bat_path: string;
  restart_required: boolean;
}

export interface ActivityEntry {
  at: string;
  by: string | null;
  kind: string;
  case_id: string | null;
  title: string | null;
  status: string | null;
  progress_pct: number | null;
  text: string | null;
  source_id: string | null;
  target_fiscal_year: number | null;
  source_fiscal_year: number | null;
  fiscal_year: number | null;
  count: number | null;
  changes?: { field: string; old: string; new: string }[] | null;
}

export interface ActivityResponse {
  total: number;
  entries: ActivityEntry[];
}

export interface GanttBar {
  case_id: string;
  title: string;
  start: string | null;
  end: string | null;
  progress_pct: number;
  status: string;
  assignees: string[];
  importance: Importance;
}
export interface GanttGroup {
  key: string;
  label: string;
  bars: GanttBar[];
}
export interface GanttResponse {
  group_by: "major" | "minor" | "assignee" | "none";
  groups: GanttGroup[];
}

async function request<T>(url: string, init?: RequestInit): Promise<{ data: T; etag: string | null }> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const etag = res.headers.get("ETag");
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    const err: ApiError = { status: res.status, body };
    throw err;
  }
  if (res.status === 204) {
    return { data: undefined as T, etag };
  }
  const data = (await res.json()) as T;
  return { data, etag };
}

export interface CasesImportError {
  row: number;
  field: string;
  message: string;
  id: string;
}

export interface CasesImportResult {
  mode: "replace" | "upsert" | "append";
  dry_run: boolean;
  total_rows: number;
  valid_rows: number;
  errors: CasesImportError[];
  created: number;
  updated: number;
  deleted: number;
  snapshot_path: string | null;
}

export interface ApiError {
  status: number;
  body: unknown;
}

export const api = {
  me: () => request<MeResponse>("/api/me").then((r) => r.data),
  shutdown: () =>
    fetch("/api/shutdown", { method: "POST", headers: { "Content-Type": "application/json" } }),
  users: {
    merge: (alias: string, login: string) =>
      request<{ replaced: number }>("/api/users/merge", {
        method: "POST",
        body: JSON.stringify({ alias, login }),
      }).then((r) => r.data),
  },
  config: {
    get: () => request<ConfigDoc>("/api/config").then((r) => r.data),
    put: (doc: ConfigDoc, ifMatch: string) =>
      request<ConfigDoc>("/api/config", {
        method: "PUT",
        headers: { "If-Match": ifMatch },
        body: JSON.stringify(doc),
      }).then((r) => r.data),
  },
  system: {
    getDataDir: () => request<DataDirInfo>("/api/system/data-dir").then((r) => r.data),
    updateDataDir: (path: string) =>
      request<DataDirUpdateResponse>("/api/system/data-dir", {
        method: "POST",
        body: JSON.stringify({ path }),
      }).then((r) => r.data),
  },
  cases: {
    list: () => request<CaseSummary[]>("/api/cases").then((r) => r.data),
    get: async (id: string): Promise<{ data: Case; etag: string | null; archivedYear: number | null }> => {
      const res = await fetch(`/api/cases/${id}`, {
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ detail: res.statusText }));
        throw { status: res.status, body } as ApiError;
      }
      const data = (await res.json()) as Case;
      const etag = res.headers.get("ETag");
      const ay = res.headers.get("X-Archived-Year");
      return { data, etag, archivedYear: ay ? Number(ay) : null };
    },
    window: (params: { from: string; to: string; includeArchived?: boolean }) => {
      const u = new URLSearchParams();
      u.set("from", params.from);
      u.set("to", params.to);
      if (params.includeArchived !== undefined) u.set("include_archived", String(params.includeArchived));
      return request<(CaseSummary & { archived_year: number | null })[]>(
        `/api/cases/window?${u.toString()}`,
      ).then((r) => r.data);
    },
    create: (payload: Partial<Case>) =>
      request<Case>("/api/cases", { method: "POST", body: JSON.stringify(payload) }),
    update: (id: string, payload: Partial<Case>, ifMatch: string) =>
      request<Case>(`/api/cases/${id}`, {
        method: "PUT",
        headers: { "If-Match": ifMatch },
        body: JSON.stringify(payload),
      }),
    addInstruction: (id: string, kind: InstructionKind, text: string) =>
      request<Case>(`/api/cases/${id}/instructions`, {
        method: "POST",
        body: JSON.stringify({ kind, text }),
      }),
    updateInstruction: (id: string, idx: number, kind: InstructionKind, text: string) =>
      request<Case>(`/api/cases/${id}/instructions/${idx}`, {
        method: "PUT",
        body: JSON.stringify({ kind, text }),
      }),
    deleteInstruction: (id: string, idx: number) =>
      request<Case>(`/api/cases/${id}/instructions/${idx}`, {
        method: "DELETE",
      }),
    cloneNext: (id: string) =>
      request<Case>(`/api/cases/${id}/clone_to_next_year`, { method: "POST" }),
    remove: (id: string) =>
      request<void>(`/api/cases/${id}`, { method: "DELETE" }),
  },
  attachments: {
    upload: async (caseId: string, file: File): Promise<Attachment> => {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/cases/${caseId}/attachments`, {
        method: "POST",
        body: fd,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ detail: res.statusText }));
        throw { status: res.status, body } as ApiError;
      }
      return (await res.json()) as Attachment;
    },
    downloadUrl: (caseId: string, attachmentId: string) =>
      `/api/cases/${caseId}/attachments/${attachmentId}`,
    remove: async (caseId: string, attachmentId: string): Promise<void> => {
      const res = await fetch(`/api/cases/${caseId}/attachments/${attachmentId}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({ detail: res.statusText }));
        throw { status: res.status, body } as ApiError;
      }
    },
  },
  gantt: (params: { groupBy?: "major" | "minor" | "assignee" | "none"; fiscalYear?: number; major?: string; importance?: "high" | "high_mid" } = {}) => {
    const q = new URLSearchParams();
    if (params.groupBy) q.set("groupBy", params.groupBy);
    if (params.fiscalYear) q.set("fiscal_year", String(params.fiscalYear));
    if (params.major) q.set("major", params.major);
    if (params.importance) q.set("importance", params.importance);
    const qs = q.toString();
    return request<GanttResponse>(`/api/gantt${qs ? `?${qs}` : ""}`).then((r) => r.data);
  },
  ganttExportUrl: (params: { fiscalYear?: number; from?: string; to?: string; major?: string; importance?: "high" | "high_mid" } = {}) => {
    const q = new URLSearchParams();
    if (params.fiscalYear) q.set("fiscalYear", String(params.fiscalYear));
    if (params.from) q.set("from", params.from);
    if (params.to) q.set("to", params.to);
    if (params.major) q.set("major", params.major);
    if (params.importance) q.set("importance", params.importance);
    const qs = q.toString();
    return `/api/gantt/export.xlsx${qs ? `?${qs}` : ""}`;
  },
  casesExportForImportUrl: (params: { fiscalYear?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.fiscalYear) q.set("fiscalYear", String(params.fiscalYear));
    const qs = q.toString();
    return `/api/cases/export_for_import.csv${qs ? `?${qs}` : ""}`;
  },
  casesImportTemplateUrl: () => "/api/cases/import_template.csv",
  casesImport: async (params: {
    file: File;
    mode: "replace" | "upsert" | "append";
    dryRun: boolean;
  }): Promise<CasesImportResult> => {
    const fd = new FormData();
    fd.append("file", params.file);
    fd.append("mode", params.mode);
    fd.append("dry_run", params.dryRun ? "true" : "false");
    const res = await fetch("/api/cases/import", { method: "POST", body: fd });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }));
      throw { status: res.status, body } as ApiError;
    }
    return (await res.json()) as CasesImportResult;
  },
  casesCsvUrl: (params: { fiscalYear?: number; major?: string; status?: string; assignee?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.fiscalYear) q.set("fiscalYear", String(params.fiscalYear));
    if (params.major) q.set("major", params.major);
    if (params.status) q.set("status", params.status);
    if (params.assignee) q.set("assignee", params.assignee);
    const qs = q.toString();
    return `/api/cases/export.csv${qs ? `?${qs}` : ""}`;
  },
  activity: {
    list: (params: {
      caseId?: string;
      by?: string;
      kind?: string;
      q?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    } = {}) => {
      const u = new URLSearchParams();
      if (params.caseId) u.set("caseId", params.caseId);
      if (params.by) u.set("by", params.by);
      if (params.kind) u.set("kind", params.kind);
      if (params.q) u.set("q", params.q);
      if (params.from) u.set("from", params.from);
      if (params.to) u.set("to", params.to);
      if (params.limit) u.set("limit", String(params.limit));
      if (params.offset) u.set("offset", String(params.offset));
      const qs = u.toString();
      return request<ActivityResponse>(`/api/activity${qs ? `?${qs}` : ""}`).then((r) => r.data);
    },
  },
  archive: {
    list: () =>
      request<{ fiscal_year: number; count: number }[]>("/api/archive").then((r) => r.data),
    listCases: (fy: number) =>
      request<CaseSummary[]>(`/api/archive/${fy}/cases`).then((r) => r.data),
    archiveYear: (fy: number, statusFilter: string | null = "完了") =>
      request<{ fiscal_year: number; moved: string[] }>(`/api/archive/${fy}`, {
        method: "POST",
        body: JSON.stringify({ status_filter: statusFilter }),
      }).then((r) => r.data),
    archiveCase: (fy: number, caseId: string) =>
      request<{ fiscal_year: number; moved: string[] }>(`/api/archive/${fy}/cases/${caseId}`, {
        method: "POST",
      }).then((r) => r.data),
    restoreCase: (fy: number, caseId: string) =>
      request<{ fiscal_year: number; moved: string[] }>(
        `/api/archive/${fy}/cases/${caseId}/restore`,
        { method: "POST" },
      ).then((r) => r.data),
    bulkArchive: (fy: number, caseIds: string[]) =>
      request<{ fiscal_year: number; moved: string[]; failed: string[] }>(
        `/api/archive/${fy}/bulk_archive`,
        { method: "POST", body: JSON.stringify({ case_ids: caseIds }) },
      ).then((r) => r.data),
    bulkRestore: (fy: number, caseIds: string[]) =>
      request<{ fiscal_year: number; moved: string[]; failed: string[] }>(
        `/api/archive/${fy}/bulk_restore`,
        { method: "POST", body: JSON.stringify({ case_ids: caseIds }) },
      ).then((r) => r.data),
  },
  year: {
    duplicate: (params: {
      source_fiscal_year: number;
      target_fiscal_year: number;
      case_ids?: string[];
      only_templates?: boolean;
      shift_dates?: boolean;
    }) =>
      request<{ created: Case[] }>("/api/year/duplicate", {
        method: "POST",
        body: JSON.stringify(params),
      }).then((r) => r.data),
  },
};
