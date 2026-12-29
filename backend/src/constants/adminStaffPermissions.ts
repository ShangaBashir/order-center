export interface AdminPermissionItem {
  key: string;
  label: string;
  description: string;
}

export interface AdminPermissionCategory {
  id: string;
  label: string;
  description: string;
  permissions: AdminPermissionItem[];
}

export const ADMIN_STAFF_PERMISSION_CATEGORIES: AdminPermissionCategory[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Overview screens and live operational summaries.',
    permissions: [
      { key: 'dashboard.view', label: 'View Dashboard', description: 'Access the administrative dashboard overview and order summaries.' },
    ],
  },
  {
    id: 'customers',
    label: 'Customers',
    description: 'Customer directory records and profiles.',
    permissions: [
      { key: 'customers.view', label: 'View Customers', description: 'Browse and view customer records.' },
      { key: 'customers.create', label: 'Create Customers', description: 'Register new customer accounts.' },
      { key: 'customers.edit', label: 'Edit Customers', description: 'Modify existing customer details.' },
      { key: 'customers.delete', label: 'Delete Customers', description: 'Remove customer records.' },
    ],
  },
  {
    id: 'orders',
    label: 'Orders',
    description: 'Customer orders and lifecycle status management.',
    permissions: [
      { key: 'orders.view', label: 'View Orders', description: 'Browse and inspect customer orders.' },
      { key: 'orders.create', label: 'Create Orders', description: 'Register new customer orders.' },
      { key: 'orders.edit', label: 'Edit Orders', description: 'Update existing order details and items.' },
      { key: 'orders.status', label: 'Update Order Status', description: 'Change shipment status and history.' },
      { key: 'orders.delete', label: 'Delete Orders', description: 'Delete existing orders.' },
    ],
  },
  {
    id: 'tracking',
    label: 'Tracking',
    description: 'Shipment tracking timelines and updates.',
    permissions: [
      { key: 'tracking.view', label: 'View Tracking', description: 'Look up order tracking timelines and status history.' },
      { key: 'tracking.update', label: 'Update Tracking', description: 'Update shipment tracking details and ETA.' },
    ],
  },
  {
    id: 'invoices',
    label: 'Invoices',
    description: 'Official customer invoices and PDF exports.',
    permissions: [
      { key: 'invoices.view', label: 'View Invoices', description: 'Preview and list customer invoices.' },
      { key: 'invoices.create', label: 'Create Invoices', description: 'Create new official invoices.' },
      { key: 'invoices.edit', label: 'Edit Invoices', description: 'Modify existing invoices and apply approvals.' },
      { key: 'invoices.export', label: 'Print & Download PDF', description: 'Export and print official A4 invoice PDFs.' },
      { key: 'invoices.delete', label: 'Delete Invoices', description: 'Cancel or delete invoices.' },
    ],
  },
  {
    id: 'payments',
    label: 'Payments',
    description: 'Customer invoice payments and refunds.',
    permissions: [
      { key: 'payments.view', label: 'View Payments', description: 'View payment histories and remaining balances.' },
      { key: 'payments.record', label: 'Record Payments', description: 'Record and update customer invoice payments.' },
      { key: 'payments.refund', label: 'Process Refunds', description: 'Issue refunds on customer invoices.' },
    ],
  },
  {
    id: 'accounting',
    label: 'Accounting',
    description: 'Order expenses and internal financial entries.',
    permissions: [
      { key: 'accounting.view', label: 'View Accounting', description: 'View order expenses and internal financial breakdowns.' },
      { key: 'accounting.expenses', label: 'Manage Expenses', description: 'Add, edit, and delete order additional expenses.' },
    ],
  },
  {
    id: 'website',
    label: 'Website CMS',
    description: 'Public website pages, offers, and banners.',
    permissions: [
      { key: 'website.view', label: 'View Website CMS', description: 'Open and inspect Website CMS content.' },
      { key: 'website.edit', label: 'Edit Website Content', description: 'Save, reset, and restore public website content.' },
    ],
  },
  {
    id: 'tasks',
    label: 'Internal Administrative Tasks',
    description: 'Internal company tasks (separate from procurement).',
    permissions: [
      { key: 'tasks.view', label: 'View Assigned Tasks', description: 'View and update status on assigned internal administrative tasks.' },
      { key: 'tasks.manage', label: 'Manage All Tasks', description: 'View internal administrative tasks across the office.' },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    description: 'Operational reports and data exports.',
    permissions: [
      { key: 'reports.view', label: 'View Reports', description: 'Access summary reports and export summaries.' },
      { key: 'reports.export', label: 'Export Data & Backups', description: 'Generate and download data exports.' },
    ],
  },
  {
    id: 'members',
    label: 'Member Orders',
    description: 'Permission-scoped reminders for assigned procurement members.',
    permissions: [
      {
        key: 'members.sendReminders',
        label: 'Send Member Order Reminders',
        description: 'Send manual WhatsApp task reminders to assigned Members for pending or unfinished orders.',
      },
    ],
  },
];

export const ADMIN_STAFF_PERMISSION_DEFINITIONS: AdminPermissionItem[] =
  ADMIN_STAFF_PERMISSION_CATEGORIES.flatMap((c) => c.permissions);

export const ALL_ADMIN_STAFF_PERMISSION_KEYS: string[] =
  ADMIN_STAFF_PERMISSION_DEFINITIONS.map((p) => p.key);

// Strict least-privilege defaults: a new Administrative Staff account receives NO automatic access.
export const DEFAULT_ADMIN_STAFF_PERMISSIONS: Record<string, boolean> =
  ALL_ADMIN_STAFF_PERMISSION_KEYS.reduce((acc, key) => {
    acc[key] = false;
    return acc;
  }, {} as Record<string, boolean>);

export const ALL_TRUE_ADMIN_STAFF_PERMISSIONS: Record<string, boolean> =
  ALL_ADMIN_STAFF_PERMISSION_KEYS.reduce((acc, key) => {
    acc[key] = true;
    return acc;
  }, {} as Record<string, boolean>);

// Maps legacy flat keys (if any older draft record exists) cleanly without elevating privileges
const LEGACY_KEY_MAP: Record<string, string[]> = {
  viewDashboard: ['dashboard.view'],
  manageCustomers: ['customers.view', 'customers.create', 'customers.edit'],
  manageOrders: ['orders.view', 'orders.create', 'orders.edit', 'orders.status'],
  manageTracking: ['tracking.view', 'tracking.update'],
  manageInvoices: ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.export'],
  viewReports: ['reports.view'],
  manageWebsite: ['website.view', 'website.edit'],
};

export function normalizeAdminStaffPermissions(raw?: any): Record<string, boolean> {
  const out: Record<string, boolean> = { ...DEFAULT_ADMIN_STAFF_PERMISSIONS };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of ALL_ADMIN_STAFF_PERMISSION_KEYS) {
    if (typeof raw[key] === 'boolean') {
      out[key] = raw[key];
    }
  }
  for (const [legacyKey, mappedKeys] of Object.entries(LEGACY_KEY_MAP)) {
    if (raw[legacyKey] === true) {
      for (const mk of mappedKeys) {
        if (typeof raw[mk] !== 'boolean') out[mk] = true;
      }
    }
  }
  return out;
}

export function hasAnyPermission(
  perms: Record<string, boolean> | undefined | null,
  required: string[]
): boolean {
  if (!perms) return false;
  return required.some((key) => perms[key] === true);
}
