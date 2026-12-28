import type { ListResponse } from '@/api/list'
/** Configuration API shapes (/api/v1/config). Each build step adds its own. */

// ── A01 · Configuration home ──

export interface ConfigDashboardCard {
  key: string
  label: string
  /** "14", or "0 of 2" for two-factor */
  value: string
  sub: string
  to: string
}

export interface ConfigAttention {
  key: string
  /** The linked words that start the line: "2 users", "Auditor", "Company" */
  lead: string
  text: string
  to: string
}

export interface ConfigSecurityEvent {
  id: string
  at: string
  kind: string
  userName: string | null
  message: string
}

export interface ConfigDashboard {
  cards: ConfigDashboardCard[]
  attention: ConfigAttention[]
  security: ConfigSecurityEvent[]
}

// ── Activity (as every record page shows it) ──

export interface ActivityItem {
  id: string
  action: string
  message: string
  comment: string | null
  userCode: string
  userName: string
  at: string
}

// ── A04 · Company ──

export type CompanyAction = 'edit' | 'deactivate' | 'activate' | 'addBranch'

export interface CompanySummary {
  id: string
  code: string
  legalName: string
  isActive: boolean
  branches: number
}

export interface CompanyBranchRow {
  id: string
  code: string
  name: string
  /** Parent branch code, or null at the top */
  parent: string | null
  docPrefix: string | null
  users: number
  isActive: boolean
}

export interface CompanyInput {
  legalName: string
  registrationNo: string | null
  tin: string | null
  salesTaxNo: string | null
  serviceTaxNo: string | null
  myinvoisName: string | null
  address: string | null
  phone: string | null
  email: string | null
  bankName: string | null
  bankAccountNo: string | null
  paymentNote: string | null
}

export interface CompanyDetail extends CompanyInput {
  id: string
  code: string
  baseCurrency: string
  /** "MYR · Ringgit Malaysia" */
  currencyText: string
  timeZone: string
  isActive: boolean
  version: number
  /** "CLB Groups Sdn Bhd · MYR · 2 branches" */
  subtitle: string
  demoFields: string[]
  /** "The TIN, registration and tax numbers are demo values." */
  demoNotice: string | null
  branches: CompanyBranchRow[]
  activity: ActivityItem[]
  allowedActions: CompanyAction[]
}

// ── A05 · Branches ──

export interface BranchTreeRow {
  id: string
  code: string
  name: string
  legalEntityId: string
  parentId: string | null
  docPrefix: string | null
  users: number
  isActive: boolean
  depth: number
}

export interface BranchTree {
  companies: { id: string; code: string; legalName: string; isActive: boolean; branches: BranchTreeRow[] }[]
  canEdit: boolean
}

export interface BranchInput {
  name: string
  legalEntityId: string
  parentId: string | null
  docPrefix: string | null
  address: string | null
  phone: string | null
  email: string | null
  myinvoisBranchName: string | null
}

export interface OpenDocument {
  module: string
  docType: string
  docTypeLabel: string
  docNo: string
  status: string
  statusLabel: string
}

export interface BranchDetail extends BranchInput {
  id: string
  code: string
  company: { code: string; legalName: string; isActive: boolean }
  isActive: boolean
  version: number
  demoNotice: string | null
  inUse: {
    /** "12 users work here, 2 warehouses belong to it …" */
    text: string
    users: number
    onlyBranchFor: string[]
    warehouses: string[]
    documents: number
    open: OpenDocument[]
    references: { module: string; label: string; count: number }[]
  }
  refusals: { deactivate: string | null; activate: string | null }
  canEdit: boolean
}

// ── A06, A07 · Users ──

export type TwoFactorState = 'REQUIRED_MISSING' | 'REQUIRED_SET' | 'SET' | 'NOT_REQUIRED'
export type UserStatus = 'active' | 'locked' | 'inactive'

export interface UserListItem {
  id: string
  code: string
  name: string
  jobTitle: string | null
  email: string
  roles: { code: string; name: string }[]
  /** Default branch first */
  branches: string[]
  twoFactor: TwoFactorState
  twoFactorText: string
  lastSignInAt: string | null
  status: UserStatus
  statusLabel: string
}

export interface UserLookups {
  roles: { id: string; code: string; name: string; permissions: number; agentScope: boolean; salesAgent: boolean; twoFactor: boolean }[]
  branches: { code: string; name: string; isActive: boolean }[]
  /** Core's active salesman groups (3 Dec 2026) */
  salesGroups: string[]
  canEdit: boolean
}

export interface UserRoleRow {
  roleCode: string
  validFrom: string | null
  validUntil: string | null
}

export interface UserInput {
  name: string
  email: string
  jobTitle: string | null
  department: string | null
  salesGroup: string | null
  roles: UserRoleRow[]
  branches: string[]
  defaultBranch: string | null
}

export interface UserDetail {
  id: string
  code: string
  name: string
  email: string
  jobTitle: string | null
  department: string | null
  salesGroup: string | null
  isActive: boolean
  version: number
  status: UserStatus
  statusLabel: string
  /** "Aina Rahman · Sales agent · HQ" */
  subtitle: string
  roles: (UserRoleRow & { roleId: string; name: string; permissions: number; counts: boolean })[]
  rolesNote: string
  branches: string[]
  defaultBranch: string | null
  branchNote: string
  effective: { permissions: number; roles: number; text: string }
  signIn: {
    twoFactor: TwoFactorState
    twoFactorText: string
    lastSignInAt: string | null
    failedSignIns: number
    lockedUntil: string | null
    hasPassword: boolean
    /** On the default password until they pick their own (7 Dec 2026) */
    onDefaultPassword?: boolean
    openSessions: number
    /** The sign-in emails (set-password and reset links), newest first: the mailbox until real email is connected. Editors only. */
    emails: { id: string; kind: 'sign_in.reset' | 'sign_in.set_password'; to: string; subject: string; body: string; at: string }[]
  }
  activity: ActivityItem[]
  allowedActions: UserAction[]
  refusals: { deactivate: string | null }
}

// ── A08 to A10 · Roles and permissions ──

export interface RoleListItem {
  id: string
  code: string
  name: string
  users: number
  permissions: number
  /** "All" for Administrator */
  permissionsText: string
  /** "Their branches", "Own customers only" */
  sees: string
  twoFactor: boolean
  isStarter: boolean
}

export interface CatalogueModule {
  module: string
  label: string
  objects: { object: string; actions: { key: string; action: string }[] }[]
}

export interface RoleInput {
  name: string
  description: string | null
  agentScopeCustomers: boolean
  agentScopeDocuments: boolean
  permissions: string[]
}

export interface RoleDetail extends RoleInput {
  id: string
  code: string
  isStarter: boolean
  isAdministrator: boolean
  version: number
  /** "9 permissions · 3 users · own customers only" */
  subtitle: string
  users: { id: string; code: string; name: string; branches: string }[]
  twoFactor: { required: boolean; text: string }
  activity: ActivityItem[]
  /** Starter roles: true when Reset to starter would change nothing */
  asStarter: boolean | null
  allowedActions: ('edit' | 'reset' | 'delete')[]
  refusals: { delete: string | null }
}

export interface PermissionRow {
  module: string
  object: string
  action: string
  key: string
}

export interface PersonPermissions {
  user: { id: string; code: string; name: string; isActive: boolean }
  roles: { code: string; name: string; counts: boolean }[]
  rows: (PermissionRow & { roles: string[] })[]
  text: string
}

export interface RoleComparison {
  a: { code: string; name: string; permissions: number }
  b: { code: string; name: string; permissions: number }
  rows: (PermissionRow & { a: boolean; b: boolean })[]
  text: string
}

export type UserAction = 'edit' | 'deactivate' | 'activate' | 'send-link' | 'reset-password' | 'revoke-sessions' | 'reset-two-factor' | 'unlock'

/** A14 · Sign-in settings (CONFIG_SEED_DATA.md → Sign-in settings). */
export interface SignInSettings {
  passwordMinLength: number
  refuseCommonPasswords: boolean
  /** An upper case letter, a lower case letter and a digit (7 Dec 2026) */
  passwordMixedCase: boolean
  passwordMaxAgeDays: number | null
  lockoutAttempts: number
  lockoutMinutes: number
  lockoutPerAddress: boolean
  /** Failures from one network address that lock it (4 Dec 2026) */
  lockoutAddressAttempts: number
  idleMinutes: number
  refreshDays: number
  accessMinutes: number
  linkMinutes: number
  twoFactorRoles: string[]
  emailSetPasswordLink: boolean
}

export interface SignInSettingsView {
  settings: SignInSettings
  /** Whether a default password is set (7 Dec 2026); the password itself never comes back */
  defaultPasswordSet: boolean
  version: number
  tenantName: string
  roles: { code: string; name: string }[]
  limits: Record<'passwordMinLength' | 'lockoutAttempts' | 'lockoutAddressAttempts' | 'lockoutMinutes' | 'idleMinutes' | 'refreshDays' | 'linkMinutes', { min: number; max: number }>
  passwordAgeChoices: (number | null)[]
  allowedActions: 'edit'[]
}

/** The period filter on A12 and A13. */
export type LogPeriod = 'day' | 'week' | 'month' | 'year' | 'all'

/** A12 · one security event */
export interface SecurityEventRow {
  id: string
  at: string
  kind: string
  label: string
  group: 'done' | 'pending' | 'cancelled' | 'draft'
  userCode: string | null
  who: string
  /** An administrator who acted on someone else's account */
  by: string | null
  detail: string
  branchCode: string | null
}

export interface SecurityEventPage extends ListResponse<SecurityEventRow> {
  filters: { kinds: { kind: string; label: string }[]; people: { code: string; name: string }[] }
}

/** A13 · one change */
export interface AuditRow {
  id: string
  at: string
  module: 'purchase' | 'sales' | 'core' | 'config' | null
  moduleLabel: string
  entityType: string
  entityId: string
  record: string
  message: string
  comment: string | null
  userCode: string
  who: string
  hasChanges: boolean
}

export interface AuditPage extends ListResponse<AuditRow> {
  filters: { modules: { key: string; label: string }[]; people: { code: string; name: string }[] }
}

export interface AuditDetail extends AuditRow {
  changes: { field: string; label: string; from: string | null; to: string | null }[]
  jobTitle: string | null
  /** "7f3c…e21": the request that made it */
  request: string | null
  sameRequest: AuditRow[]
}


/** A15 · Phone App (phase 5): what the company's phones show. */
export interface AppContentView {
  duitNowFileId: string | null
  duitNowName: string | null
  /** The QR picture's address, when it is set and still there */
  duitNowUrl: string | null
  contacts: { label: string; phone: string }[]
  officeHours: string | null
  /** 28 Dec 2026: sent with an order's PDF on WhatsApp */
  whatsappGreeting?: string | null
  version: number
  allowedActions: 'edit'[]
}

/** A16 · Email Sending (3 Dec 2026) */
export interface SenderPair {
  from: string | null
  replyTo: string | null
}
export interface EmailSendersView {
  company: SenderPair
  branches: (SenderPair & { code: string; name: string })[]
  kinds: (SenderPair & { key: string; label: string; module: string })[]
  version: number
  allowedActions: string[]
}
