import { api } from '@/api/http'
import type { ListQuery, ListResponse } from '@/api/list'
import type {
  EmailSendersView,
  SenderPair,
  AuditDetail,
  AuditPage,
  SecurityEventPage,
  BranchDetail,
  BranchInput,
  BranchTree,
  CatalogueModule,
  CompanyDetail,
  CompanyInput,
  CompanySummary,
  ConfigDashboard,
  PersonPermissions,
  RoleComparison,
  RoleDetail,
  RoleInput,
  RoleListItem,
  SignInSettings,
  SignInSettingsView,
  UserDetail,
  UserInput,
  UserListItem,
  UserLookups, AppContentView } from '../types'

/** Configuration API (/api/v1/config). Each build step adds its resources here. */
export const configApi = {
  dashboard: () => api<ConfigDashboard>('/config/dashboard'),
}

export const configCompaniesApi = {
  list: () => api<{ items: CompanySummary[]; canEdit: boolean }>('/config/companies'),
  get: (id: string) => api<CompanyDetail>(`/config/companies/${id}`),
  create: (input: CompanyInput & { code: string }) => api<CompanyDetail>('/config/companies', { method: 'POST', body: input }),
  update: (id: string, input: CompanyInput & { version: number }) => api<CompanyDetail>(`/config/companies/${id}`, { method: 'PATCH', body: input }),
  setActive: (id: string, action: 'deactivate' | 'activate', version: number) => api<CompanyDetail>(`/config/companies/${id}/${action}`, { method: 'POST', body: { version } }),
}

export const configBranchesApi = {
  list: () => api<BranchTree>('/config/branches'),
  get: (id: string) => api<BranchDetail>(`/config/branches/${id}`),
  create: (input: BranchInput & { code: string }) => api<BranchDetail>('/config/branches', { method: 'POST', body: input }),
  update: (id: string, input: BranchInput & { isActive: boolean; version: number }) => api<BranchDetail>(`/config/branches/${id}`, { method: 'PATCH', body: input }),
}

export const configUsersApi = {
  list: (query: ListQuery) => api<ListResponse<UserListItem>>('/config/users', { query }),
  lookups: () => api<UserLookups>('/config/users/lookups'),
  get: (id: string) => api<UserDetail>(`/config/users/${id}`),
  create: (input: UserInput & { code: string }) => api<UserDetail>('/config/users', { method: 'POST', body: input }),
  update: (id: string, input: UserInput & { version: number }) => api<UserDetail>(`/config/users/${id}`, { method: 'PATCH', body: input }),
  setActive: (id: string, action: 'deactivate' | 'activate', version: number) => api<UserDetail>(`/config/users/${id}/${action}`, { method: 'POST', body: { version } }),
  /** A07 · Sign-in card */
  signInAction: (id: string, action: 'send-link' | 'reset-password' | 'revoke-sessions' | 'reset-two-factor' | 'unlock') => api<UserDetail>(`/config/users/${id}/${action}`, { method: 'POST' }),
}

export const configSettingsApi = {
  signIn: () => api<SignInSettingsView>('/config/settings/sign-in'),
  saveSignIn: (input: Partial<SignInSettings> & { version: number }) => api<SignInSettingsView>('/config/settings/sign-in', { method: 'PATCH', body: input }),
  /** A15 · Phone App (phase 5): what the phones show. */
  appContent: () => api<AppContentView>('/config/settings/app-content'),
  saveAppContent: (input: { duitNowFileId: string | null; duitNowName: string | null; contacts: { label: string; phone: string }[]; officeHours: string | null; whatsappGreeting?: string | null; version: number }) =>
    api<AppContentView>('/config/settings/app-content', { method: 'PUT', body: input }),
  /** A16 · Email Sending (3 Dec 2026): the company's sender addresses. */
  emailSenders: () => api<EmailSendersView>('/config/settings/email-senders'),
  saveEmailSenders: (input: { company: SenderPair; branches: Record<string, SenderPair>; kinds: Record<string, SenderPair>; version: number }) =>
    api<EmailSendersView>('/config/settings/email-senders', { method: 'PUT', body: input }),
  testEmail: (input: { to: string; kind?: string; branchCode?: string }) =>
    api<SenderPair & { to: string; note: string }>('/config/settings/email-senders/test', { method: 'POST', body: input }),
}

export const configRolesApi = {
  list: () => api<{ items: RoleListItem[]; canEdit: boolean }>('/config/roles'),
  get: (id: string) => api<RoleDetail>(`/config/roles/${id}`),
  create: (input: RoleInput & { code: string }) => api<RoleDetail>('/config/roles', { method: 'POST', body: input }),
  update: (id: string, input: RoleInput & { version: number }) => api<RoleDetail>(`/config/roles/${id}`, { method: 'PATCH', body: input }),
  resetToStarter: (id: string, version: number) => api<RoleDetail>(`/config/roles/${id}/reset-to-starter`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/config/roles/${id}`, { method: 'DELETE', query: { version } }),
}

export const configPermissionsApi = {
  catalogue: () => api<{ modules: CatalogueModule[]; total: number }>('/config/permissions/catalogue'),
  person: (userId: string) => api<PersonPermissions>(`/config/permissions/user/${userId}`),
  compare: (a: string, b: string) => api<RoleComparison>('/config/permissions/compare', { query: { a, b } }),
}

/** A12 security log and A13 audit trail: read only. Export downloads every matching row as CSV. */
export const configLogsApi = {
  securityEvents: (query: ListQuery) => api<SecurityEventPage>('/config/security-events', { query }),
  audit: (query: ListQuery) => api<AuditPage>('/config/audit', { query }),
  change: (id: string) => api<AuditDetail>(`/config/audit/${id}`),
}

