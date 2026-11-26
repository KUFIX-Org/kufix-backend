// Business lookup constants. Provider/category/bank records live in seed/ and must be seeded manually.

export const DOCUMENT_TYPES = [
  { type: 'national-id', label: 'National ID Card', level: 'Identity checked' },
  { type: 'passport', label: 'International Passport', level: 'Identity checked' },
  { type: 'drivers-license', label: "Driver's License", level: 'Identity checked' },
  { type: 'nin-slip', label: 'National Identification Number (NIN) Slip', level: 'Identity checked' },
  { type: 'cac', label: 'CAC Business Registration Document', level: 'Business/profile reviewed' },
  { type: 'utility-bill', label: 'Utility Bill (address proof)', level: 'Business/profile reviewed' },
  { type: 'certificate', label: 'Professional Certificate / Licensed Trade Document', level: 'Professional credentials checked' },
];

export const VERIFICATION_LEVELS = [
  'Not verified',
  'Phone verified',
  'Identity checked',
  'Business/profile reviewed',
  'Professional credentials checked',
];

export const BOOKING_STATUS_TRANSITIONS = {
  Pending: ['Accepted', 'Rejected'],
  Accepted: ['In Progress'],
  'In Progress': ['Completed'],
};

export const URGENCY_OPTIONS = ['Flexible', 'This week', 'Urgent'];
export const SUPPORT_STATUSES = ['Open', 'In Progress', 'Resolved'];
export const THREAD_STATUSES = ['Open', 'Resolved'];
export const WALLET_TYPES = ['deposit', 'escrow_hold', 'escrow_release', 'refund', 'withdrawal'];
export const SESSION_COOKIE = 'kufix_session_v3';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 14;
