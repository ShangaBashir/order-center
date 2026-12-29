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

export const ALL_ADMIN_STAFF_PERMISSION_KEYS: string[] =
  ADMIN_STAFF_PERMISSION_CATEGORIES.flatMap((c) => c.permissions.map((p) => p.key));

export const DEFAULT_ADMIN_STAFF_PERMISSIONS: Record<string, boolean> =
  ALL_ADMIN_STAFF_PERMISSION_KEYS.reduce((acc, key) => {
    acc[key] = false;
    return acc;
  }, {} as Record<string, boolean>);

export function hasUserPermission(
  user: { role?: string; permissions?: Record<string, boolean> } | null | undefined,
  required: string[]
): boolean {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  if (role === 'admin') return true;
  if (role !== 'admin_staff') return false;
  if (!required || required.length === 0) return true;
  const perms = user.permissions || {};
  return required.some((k) => perms[k] === true);
}

/**
 * Determines the landing route strictly from account classification and explicit permissions.
 * Job titles are descriptive only and are never consulted for routing or access.
 */
export function getDashboardLandingRoute(user?: { role?: string; permissions?: Record<string, boolean> } | null): string {
  const role = String(user?.role || '').toLowerCase();
  if (role === 'admin') return '/admin';
  if (role === 'staff' || role === 'member') return '/admin/members/dashboard';
  if (role === 'admin_staff') {
    const p = user?.permissions || {};
    if (p['dashboard.view']) return '/admin';
    if (p['customers.view'] || p['customers.create'] || p['customers.edit']) return '/admin/customers';
    if (p['orders.view'] || p['orders.create'] || p['orders.edit'] || p['orders.status']) return '/admin/orders';
    if (p['tracking.view'] || p['tracking.update']) return '/admin/tracking';
    if (p['invoices.view'] || p['invoices.create'] || p['invoices.edit'] || p['invoices.export'] || p['payments.view'] || p['payments.record']) return '/admin/invoices';
    if (p['website.view'] || p['website.edit']) return '/admin/website';
    if (p['reports.view'] || p['reports.export']) return '/admin/data';
    if (p['tasks.view'] || p['tasks.manage']) return '/admin/my-tasks';
    return '/admin/staff-home';
  }
  return '/admin/login';
}
