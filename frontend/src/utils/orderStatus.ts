// One colour per order status, shared by the admin dashboard and the orders list
export const STATUS_BADGE_CLASS: Record<string, string> = {
  'Purchased': 'bg-amber-100 text-amber-900 border-amber-300',
  'Received in Warehouse': 'bg-sky-100 text-sky-900 border-sky-300',
  'In Office': 'bg-blue-100 text-blue-900 border-blue-300',
  'Dispatched from Warehouse': 'bg-[#711612]/10 text-[#711612] border-[#711612]/30',
  'Arrived': 'bg-indigo-100 text-indigo-900 border-indigo-300',
  'Done': 'bg-emerald-100 text-emerald-900 border-emerald-300',
  'Canceled': 'bg-red-100 text-red-900 border-red-300',
};

export const getStatusBadgeClass = (status: string) =>
  STATUS_BADGE_CLASS[status] || 'bg-slate-100 text-slate-800 border-slate-300';

// Every status an order can have, in lifecycle order ('In Office' is the older name kept for old orders)
export const DASHBOARD_STATUSES: { status: string; hint: string }[] = [
  { status: 'Purchased', hint: 'Bought from supplier' },
  { status: 'Received in Warehouse', hint: 'At the origin warehouse' },
  { status: 'In Office', hint: 'At the office (older status)' },
  { status: 'Dispatched from Warehouse', hint: 'On the way' },
  { status: 'Arrived', hint: 'Arrived & ready' },
  { status: 'Done', hint: 'Delivered / completed' },
  { status: 'Canceled', hint: 'Canceled orders' },
];
