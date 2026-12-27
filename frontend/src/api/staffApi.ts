import axios from 'axios';
import type { AdminPermissionCategory, AdminPermissionItem } from '../constants/adminStaffPermissions';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

const staffHttp = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20000,
  headers: { 'Content-Type': 'application/json' },
});

staffHttp.interceptors.request.use((config) => {
  const token = localStorage.getItem('ordercenter_admin_token');
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export interface StaffAccount {
  id: string;
  name: string;
  email: string;
  phone: string;
  jobTitle: string;
  role: 'admin_staff';
  classificationLabel: string;
  isActive: boolean;
  permissions: Record<string, boolean>;
  lastLoginAt: string | null;
  createdAt: string | null;
  taskStats: {
    assigned: number;
    pending: number;
    inProgress: number;
    completed: number;
  };
}

export type AdminTaskPriority = 'Low' | 'Normal' | 'High' | 'Urgent';
export type AdminTaskStatus = 'Pending' | 'In Progress' | 'Completed' | 'Cancelled';

export interface StaffTask {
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
  createdByName: string;
  completedAt: string | null;
  createdAt: string | null;
}

export interface StaffActivityLogEntry {
  id: string;
  staffId: string;
  staffName: string;
  action: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  note: string;
  timestamp: string;
}

const errMsg = (err: any, fallback: string) =>
  new Error(err?.response?.data?.message || err?.message || fallback);

export const staffApi = {
  async getMyPermissions(): Promise<{
    role: string;
    classificationLabel?: string;
    jobTitle?: string;
    permissions: Record<string, boolean>;
  }> {
    try {
      const res = await staffHttp.get('/staff/me/permissions');
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to load permissions.');
    }
  },
  async listMyTasks(): Promise<{ tasks: StaffTask[] }> {
    try {
      const res = await staffHttp.get('/staff/me/tasks');
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to load assigned internal tasks.');
    }
  },
  async updateMyTaskStatus(
    id: string,
    status: AdminTaskStatus,
    note?: string
  ): Promise<{ message: string; task: StaffTask }> {
    try {
      const res = await staffHttp.patch(`/staff/me/tasks/${encodeURIComponent(id)}/status`, { status, note });
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to update task status.');
    }
  },
  async listStaff(): Promise<{
    staff: StaffAccount[];
    categories: AdminPermissionCategory[];
    definitions: AdminPermissionItem[];
  }> {
    try {
      const res = await staffHttp.get('/staff');
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to load Administrative Staff accounts.');
    }
  },
  async createStaff(payload: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    jobTitle?: string;
    permissions?: Record<string, boolean>;
  }): Promise<{ message: string; staff: StaffAccount }> {
    try {
      const res = await staffHttp.post('/staff', payload);
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to create Administrative Staff account.');
    }
  },
  async updateStaff(
    id: string,
    payload: Partial<{
      name: string;
      email: string;
      phone: string;
      jobTitle: string;
      password: string;
      isActive: boolean;
      permissions: Record<string, boolean>;
    }>
  ): Promise<{ message: string; staff: StaffAccount }> {
    try {
      const res = await staffHttp.patch(`/staff/${encodeURIComponent(id)}`, payload);
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to update Administrative Staff account.');
    }
  },
  async updatePermissions(
    id: string,
    permissions: Record<string, boolean>
  ): Promise<{ message: string; staff: StaffAccount }> {
    try {
      const res = await staffHttp.put(`/staff/${encodeURIComponent(id)}/permissions`, { permissions });
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to update permissions.');
    }
  },
  async deleteStaff(id: string): Promise<{ message: string }> {
    try {
      const res = await staffHttp.delete(`/staff/${encodeURIComponent(id)}`);
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to delete Administrative Staff account.');
    }
  },
  async listTasks(): Promise<{ tasks: StaffTask[] }> {
    try {
      const res = await staffHttp.get('/staff/tasks');
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to load internal administrative tasks.');
    }
  },
  async assignTask(payload: {
    staffId: string;
    title: string;
    description?: string;
    priority?: AdminTaskPriority;
    dueDate?: string;
  }): Promise<{ message: string; task: StaffTask }> {
    try {
      const res = await staffHttp.post('/staff/tasks', payload);
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to assign internal task.');
    }
  },
  async deleteTask(id: string): Promise<{ message: string }> {
    try {
      const res = await staffHttp.delete(`/staff/tasks/${encodeURIComponent(id)}`);
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to delete internal task.');
    }
  },
  async listActivityLogs(staffId?: string, limit = 100): Promise<{ logs: StaffActivityLogEntry[] }> {
    try {
      const res = await staffHttp.get('/staff/activity-log', {
        params: { ...(staffId ? { staffId } : {}), limit },
      });
      return res.data;
    } catch (err) {
      throw errMsg(err, 'Failed to load activity logs.');
    }
  },
};
