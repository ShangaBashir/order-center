import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

export type AdminTaskPriority = 'Low' | 'Normal' | 'High' | 'Urgent';
export type AdminTaskStatus = 'Pending' | 'In Progress' | 'Completed' | 'Cancelled';

export interface AdminTaskActivity {
  action: string;
  status: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  note?: string;
  timestamp: string;
}

export interface AdminTaskData {
  _id: string;
  taskCode: string;
  title: string;
  description: string;
  priority: AdminTaskPriority;
  status: AdminTaskStatus;
  dueDate: string;
  assignedStaffId: string;
  assignedStaffName: string;
  assignedStaffEmail: string;
  createdById: string;
  createdByName: string;
  completedAt?: string | null;
  activityLog: AdminTaskActivity[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminAuditEntry {
  _id: string;
  staffId: string;
  staffName: string;
  action: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  note: string;
  timestamp: string;
}

class AdminTaskStore {
  private tasks: AdminTaskData[] = [];
  private audit: AdminAuditEntry[] = [];
  private dataDir = path.join(__dirname, '..', 'data');
  private tasksPath = path.join(this.dataDir, 'adminTasks.json');
  private auditPath = path.join(this.dataDir, 'adminStaffAudit.json');

  constructor() {
    this.tasks = this.loadJson<AdminTaskData[]>(this.tasksPath, []);
    this.audit = this.loadJson<AdminAuditEntry[]>(this.auditPath, []);
  }

  private loadJson<T>(filePath: string, fallback: T): T {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
      }
    } catch {}
    return fallback;
  }

  private saveJson(filePath: string, data: unknown): void {
    if (mongoose.connection.readyState === 1) return;
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch {}
  }

  public getAllTasks(): AdminTaskData[] {
    return [...this.tasks].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public findTaskById(id: string): AdminTaskData | null {
    return this.tasks.find((t) => t._id === id || t.taskCode === id) || null;
  }

  public createTask(input: Omit<AdminTaskData, '_id' | 'taskCode' | 'createdAt' | 'updatedAt'>): AdminTaskData {
    const now = new Date().toISOString();
    const year = new Date().getFullYear();
    const existingCodes = new Set(this.tasks.map((t) => t.taskCode));
    let seq = this.tasks.length + 1;
    let code = `AT-${year}-${String(seq).padStart(4, '0')}`;
    while (existingCodes.has(code)) {
      seq += 1;
      code = `AT-${year}-${String(seq).padStart(4, '0')}`;
    }
    const created: AdminTaskData = {
      ...input,
      _id: `atask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      taskCode: code,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.unshift(created);
    this.saveJson(this.tasksPath, this.tasks);
    return created;
  }

  public updateTask(id: string, updater: (t: AdminTaskData) => AdminTaskData): AdminTaskData | null {
    const idx = this.tasks.findIndex((t) => t._id === id || t.taskCode === id);
    if (idx === -1) return null;
    const next = updater({ ...this.tasks[idx] });
    next.updatedAt = new Date().toISOString();
    this.tasks[idx] = next;
    this.saveJson(this.tasksPath, this.tasks);
    return next;
  }

  public deleteTask(id: string): AdminTaskData | null {
    const idx = this.tasks.findIndex((t) => t._id === id || t.taskCode === id);
    if (idx === -1) return null;
    const [removed] = this.tasks.splice(idx, 1);
    this.saveJson(this.tasksPath, this.tasks);
    return removed;
  }

  public addAudit(entry: Omit<AdminAuditEntry, '_id' | 'timestamp'>): AdminAuditEntry {
    const item: AdminAuditEntry = {
      ...entry,
      _id: `aaud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.audit.unshift(item);
    if (this.audit.length > 1000) this.audit = this.audit.slice(0, 1000);
    this.saveJson(this.auditPath, this.audit);
    return item;
  }

  public getAuditLogs(staffId?: string, limit = 100): AdminAuditEntry[] {
    const list = staffId ? this.audit.filter((a) => a.staffId === staffId) : this.audit;
    return list.slice(0, limit);
  }
}

export const adminTaskStore = new AdminTaskStore();
