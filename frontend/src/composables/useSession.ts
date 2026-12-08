import { computed, reactive, readonly } from 'vue'
import { ApiError, onSignedOut, refreshAccess, setAccessToken, setDevBranch, setDevUser, setViewBranch } from '@/api/http'
import { authApi, sessionApi, type AuthMode, type AuthModeInfo, type DevUser, type Issued, type Me, type SignInAnswer, type TwoFactorSetup } from '@/api/session'

/**
 * Who is using the app, in two modes (CLAUDE.md → Phase 4 · A5):
 * - dev (AUTH_MODE=dev): the Dev user switcher picks a seeded user, remembered in localStorage and sent as x-dev-user;
 *   the branch switch sends x-branch.
 * - jwt (AUTH_MODE=jwt): the user signs in. The access token lives in memory, the refresh token in an httpOnly cookie,
 *   so a reload signs back in silently; a lost sign-in opens the sign-in page.
 */

const STORAGE_KEY = 'zora.devUser'
const BRANCH_KEY = 'zora.devBranch'
/** 'one' when the top bar shows the active branch only; anything else shows all of the person's branches. */
const VIEW_KEY = 'zora.branchView'

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function store(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* private mode: the choice lasts until reload */
  }
}

const state = reactive({
  ready: false,
  error: '' as string,
  mode: 'dev' as AuthMode,
  /** Sign-in mode: nobody is signed in on this device (the router opens /sign-in). */
  signedOut: false,
  /** Why the last sign-in ended ("Signed out after 30 minutes without activity."), shown on the sign-in page. */
  signedOutMessage: '' as string,
  info: null as AuthModeInfo | null,
  /** A03 · after a correct password, a code from the app is still to come. Memory only: the ticket lives 10 minutes. */
  /** On the default password (7 Dec 2026): the ticket for picking their own, and the rules in words. */
  changePassword: null as { ticket: string; hint: string } | null,
  twoFactor: null as { stage: 'code' | 'setup'; ticket: string; setup: TwoFactorSetup | null; reason: string; demoBypassCode: string | null } | null,
  /** The 8 recovery codes from a set-up just finished, shown once on the two-factor page before going on. */
  recoveryCodes: [] as string[],
  userCode: readStored(STORAGE_KEY),
  me: null as Me | null,
  users: [] as DevUser[],
  tenantName: '' as string,
  /** server now − browser now, so the top-bar clock follows DEV_TODAY */
  clockOffsetMs: 0,
  /**
   * The top bar shows all of the person's branches (the default), or only the branch they work in. Shown on every home,
   * list and report; new documents always carry the active branch.
   */
  viewAll: readStored(VIEW_KEY) !== 'one',
  /** Bumps on every user or branch switch; pages are keyed on it so they reload their data. */
  version: 0,
})

/** The branch every request narrows to: the active one when the top bar shows one branch, else none. */
function applyView(): void {
  const several = (state.me?.branches.length ?? 0) > 1
  setViewBranch(!state.viewAll && several ? (state.me?.branchCode ?? '') : '')
}

async function loadMe(): Promise<void> {
  if (state.mode === 'dev') setDevUser(state.userCode)
  const me = await sessionApi.me()
  state.me = me
  applyView()
  state.tenantName = me.tenantName || state.tenantName
  state.clockOffsetMs = new Date(me.now).getTime() - Date.now()
}

/** Dev only: open a link with ?as=AZ to act as that user (handy for testing approvals and screenshots). */
function userFromLink(): string {
  const code = new URLSearchParams(window.location.search).get('as')
  return code ? code.trim().toUpperCase() : ''
}

/** A sign-in the server no longer accepts (signed out elsewhere, idle, deactivated). */
onSignedOut((message) => {
  if (state.mode !== 'jwt' || state.signedOut) return
  state.me = null
  state.signedOut = true
  state.signedOutMessage = message
})

/** Called once by App.vue. */
async function start(): Promise<void> {
  state.error = ''
  try {
    state.info = await authApi.mode()
    state.mode = state.info.mode
    state.tenantName = state.info.tenantName
    if (state.mode === 'jwt') {
      setDevUser('')
      setDevBranch('')
      if (await refreshAccess()) await loadMe()
      else state.signedOut = true
      state.ready = true
      return
    }
    const users = await sessionApi.devUsers()
    state.users = users.items
    state.tenantName = users.tenantName ?? state.tenantName
    const linked = userFromLink()
    if (linked && users.items.some((u) => u.code === linked)) {
      state.userCode = linked
      store(STORAGE_KEY, linked)
    }
    if (!state.userCode || !users.items.some((u) => u.code === state.userCode)) {
      state.userCode = users.defaultUser ?? users.items[0]?.code ?? ''
    }
    // A remembered branch only while the user still works there.
    const branch = readStored(BRANCH_KEY)
    setDevBranch(users.items.find((u) => u.code === state.userCode)?.branchCodes.includes(branch) ? branch : '')
    await loadMe()
    state.ready = true
  } catch (error) {
    state.error = error instanceof ApiError ? error.message : 'Could not start the app.'
  }
}

async function switchUser(code: string): Promise<void> {
  if (code === state.userCode) return
  state.userCode = code
  store(STORAGE_KEY, code)
  setDevBranch('')
  store(BRANCH_KEY, '')
  setView(true)
  await loadMe()
  state.version += 1
}

/** Dev only: the people in the switcher, after a user was added, changed or deactivated. */
async function reloadUsers(): Promise<void> {
  if (state.mode !== 'dev') return
  try {
    state.users = (await sessionApi.devUsers()).items
  } catch {
    /* the list stays as it was */
  }
}

/** A sign-in that is complete: the access token in memory, the refresh token already in its cookie. */
async function finish(issued: Issued): Promise<void> {
  setAccessToken(issued.accessToken)
  state.twoFactor = null
  await loadMe()
  state.signedOut = false
  state.signedOutMessage = ''
  state.version += 1
}

/**
 * Sign-in mode: email or user code and password. 'TWO_FACTOR' when a code from the app comes next (the two-factor page
 * reads state.twoFactor). Throws the server's answer (wrong password, locked …).
 */
async function signIn(identifier: string, password: string): Promise<'DONE' | 'TWO_FACTOR' | 'CHANGE_PASSWORD'> {
  return afterAnswer(await authApi.signIn(identifier, password))
}

/** On the default password (7 Dec 2026): the password of their own, then the same next steps as sign-in. */
async function changeDefaultPassword(newPassword: string): Promise<'DONE' | 'TWO_FACTOR' | 'CHANGE_PASSWORD'> {
  if (!state.changePassword) throw new Error('Sign in first.')
  return afterAnswer(await authApi.changeDefaultPassword(state.changePassword.ticket, newPassword))
}

async function afterAnswer(answer: SignInAnswer): Promise<'DONE' | 'TWO_FACTOR' | 'CHANGE_PASSWORD'> {
  state.changePassword = null
  if (answer.step === 'CHANGE_PASSWORD') {
    state.changePassword = { ticket: answer.ticket, hint: answer.hint }
    return 'CHANGE_PASSWORD'
  }
  if (answer.step === 'DONE') {
    await finish(answer)
    return 'DONE'
  }
  state.twoFactor =
    answer.step === 'TWO_FACTOR'
      ? { stage: 'code', ticket: answer.ticket, setup: null, reason: '', demoBypassCode: answer.demoBypassCode ?? null }
      : { stage: 'setup', ticket: answer.ticket, setup: answer.setup, reason: answer.reason, demoBypassCode: answer.demoBypassCode ?? null }
  return 'TWO_FACTOR'
}

/** A03 · the code from the app, or a recovery code. Gives how many recovery codes are left when one was used. */
async function verifyTwoFactor(code: string): Promise<number | undefined> {
  if (!state.twoFactor) throw new Error('Sign in first.')
  const issued = await authApi.twoFactor(state.twoFactor.ticket, code)
  await finish(issued)
  return issued.recoveryCodesLeft
}

/** A03 · set-up: the first code from the app turns two-factor on; the recovery codes wait in state.recoveryCodes. */
async function completeTwoFactorSetup(code: string): Promise<void> {
  if (!state.twoFactor) throw new Error('Sign in first.')
  const issued = await authApi.completeSetup(state.twoFactor.ticket, code)
  state.recoveryCodes = issued.recoveryCodes
  await finish(issued)
}

function clearRecoveryCodes(): void {
  state.recoveryCodes = []
}

/** Back to the password (the ticket ran out, or another account). */
function cancelTwoFactor(): void {
  state.twoFactor = null
  state.changePassword = null
}

/** Ends this device's session; dev mode has nothing to end. */
async function signOut(): Promise<void> {
  if (state.mode !== 'jwt') return
  try {
    await authApi.signOut()
  } finally {
    setAccessToken(null)
    state.me = null
    state.signedOut = true
    state.signedOutMessage = 'You signed out.'
  }
}

/**
 * Show and work in one of the user's branches (FR-SEC-021): every home, list and report narrows to it and new documents
 * carry it. A new access token, or the x-branch header in dev mode.
 */
async function switchBranch(code: string): Promise<void> {
  if (code === state.me?.branchCode && !state.viewAll) return
  setView(false)
  if (code !== state.me?.branchCode) await setActiveBranch(code)
  else applyView()
  state.version += 1
}

/** Show all of the user's branches; new documents go to their default branch (listed first). */
async function showAllBranches(): Promise<void> {
  if (state.viewAll) return
  setView(true)
  const fallback = state.me?.branches[0]?.code
  if (fallback && fallback !== state.me?.branchCode) await setActiveBranch(fallback)
  else applyView()
  state.version += 1
}

function setView(all: boolean): void {
  state.viewAll = all
  store(VIEW_KEY, all ? '' : 'one')
}

async function setActiveBranch(code: string): Promise<void> {
  if (state.mode === 'jwt') {
    setAccessToken((await authApi.switchBranch(code)).accessToken)
  } else {
    setDevBranch(code)
    store(BRANCH_KEY, code)
  }
  await loadMe()
}

export function useSession() {
  return {
    state: readonly(state),
    start,
    switchUser,
    reloadUsers,
    signIn,
    verifyTwoFactor,
    completeTwoFactorSetup,
    clearRecoveryCodes,
    cancelTwoFactor,
    changeDefaultPassword,
    signOut,
    switchBranch,
    showAllBranches,
    isJwt: computed(() => state.mode === 'jwt'),
    user: computed(() => state.me?.user ?? null),
    today: computed(() => state.me?.today ?? ''),
    /** Current time on the business clock. */
    now: () => new Date(Date.now() + state.clockOffsetMs),
    can: (permission: string) => {
      const permissions = state.me?.permissions ?? []
      return permissions.includes('*') || permissions.includes(permission)
    },
  }
}

const ROLE_LABELS: Record<string, string> = {
  PURCHASE_BUYER: 'Buyer',
  PURCHASE_MANAGER: 'Purchasing Manager',
  BRANCH_MANAGER: 'Branch Manager',
  FINANCE_DIRECTOR: 'Finance Director',
  STORE: 'Store',
  AP_CLERK: 'AP clerk',
  REQUESTER: 'Requester',
  ADMIN: 'Admin',
  MASTER_DATA_ADMIN: 'Master Data Admin',
  AUDITOR: 'Auditor',
  SALES_AGENT: 'Sales agent',
  SALES_BILLING: 'Billing clerk',
  SALES_STORE: 'Store · delivery',
  COUNTER_STAFF: 'Counter staff',
  SALES_MANAGER: 'Sales Manager',
  FINANCE_MANAGER: 'Finance Manager',
}

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}
