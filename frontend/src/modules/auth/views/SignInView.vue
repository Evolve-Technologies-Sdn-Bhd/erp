<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '@/api/http'
import FormField from '@/components/erp/FormField.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import { useSession } from '@/composables/useSession'
import { Eye, EyeOff } from '@lucide/vue'
import AuthShell from '../AuthShell.vue'

/** A02 · Sign in (CfgSignIn.html): email or user code and password. Outside the module layout. */
const route = useRoute()
const router = useRouter()
const session = useSession()

const form = reactive({ identifier: '', password: '' })
/** On the default password (7 Dec 2026): the password of their own, typed twice. */
const own = reactive({ password: '', again: '' })
const changing = computed(() => session.state.changePassword)
const errors = ref<Record<string, string>>({})
const problem = ref('')
const busy = ref(false)
const showPassword = ref(false)

const tenantName = computed(() => session.state.tenantName)
const rules = computed(() => session.state.info?.signIn ?? { lockoutAttempts: 5, lockoutMinutes: 15, refreshDays: 30, idleMinutes: 30 })
const next = computed(() => (typeof route.query.next === 'string' && route.query.next.startsWith('/') && !route.query.next.startsWith('/sign-in') ? route.query.next : '/'))

async function submit() {
  busy.value = true
  errors.value = {}
  problem.value = ''
  try {
    await go(await session.signIn(form.identifier, form.password))
  } catch (error) {
    if (error instanceof ApiError) {
      errors.value = error.fieldErrors
      if (!error.body.errors?.length) problem.value = error.message
    } else problem.value = 'Cannot reach the server. Try again in a moment.'
    form.password = ''
  } finally {
    busy.value = false
  }
}

/** A role that needs two-factor: the code from the app (or setting it up) comes next. On the default password: stay here. */
async function go(step: 'DONE' | 'TWO_FACTOR' | 'CHANGE_PASSWORD') {
  if (step === 'CHANGE_PASSWORD') return
  if (step === 'TWO_FACTOR') await router.push({ path: '/sign-in/two-factor', query: route.query })
  else await router.replace(next.value)
}

async function saveOwn() {
  errors.value = {}
  problem.value = ''
  if (own.password !== own.again) {
    errors.value = { again: 'The two passwords are not the same.' }
    return
  }
  busy.value = true
  try {
    await go(await session.changeDefaultPassword(own.password))
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      // The ticket ran out (10 minutes): sign in again with the default password.
      session.cancelTwoFactor()
      problem.value = 'That took too long. Sign in again.'
    } else if (error instanceof ApiError) {
      errors.value = error.fieldErrors
      if (!error.body.errors?.length) problem.value = error.message
    } else problem.value = 'Cannot reach the server. Try again in a moment.'
  } finally {
    busy.value = false
  }
}

function backToSignIn() {
  session.cancelTwoFactor()
  own.password = ''
  own.again = ''
}
</script>

<template>
  <AuthShell>
    <div>
      <h1 class="erp-display m-0 text-[26px] font-semibold tracking-tight">{{ changing ? 'Pick your own password' : 'Sign in to Zora Pro ERP' }}</h1>
      <p v-if="tenantName" class="mt-1.5 mb-0 text-[13px] text-erp-muted">{{ tenantName }}</p>
    </div>

    <template v-if="!session.isJwt.value">
      <NoticeBanner kind="info">Sign-in is off: this server runs with the dev user switcher (AUTH_MODE=dev).</NoticeBanner>
      <RouterLink to="/" class="erp-btn erp-btn-primary justify-center">Open the app</RouterLink>
    </template>

    <form v-else-if="changing" class="flex flex-col gap-4" novalidate @submit.prevent="saveOwn">
      <NoticeBanner v-if="problem" kind="error">{{ problem }}</NoticeBanner>
      <NoticeBanner v-else kind="info">You signed in with the default password. Pick a password of your own to go on.</NoticeBanner>
      <FormField label="New password" for="own-password" :error="errors.newPassword">
        <input id="own-password" v-model="own.password" type="password" class="erp-input" autocomplete="new-password" autofocus maxlength="200" />
      </FormField>
      <FormField label="New password again" for="own-again" :error="errors.again">
        <input id="own-again" v-model="own.again" type="password" class="erp-input" autocomplete="new-password" maxlength="200" />
      </FormField>
      <p class="m-0 text-xs text-erp-muted">{{ changing.hint }}</p>
      <button type="submit" class="erp-btn erp-btn-primary w-full justify-center" :disabled="busy || !own.password || !own.again">{{ busy ? 'Saving…' : 'Save and sign in' }}</button>
      <button type="button" class="erp-btn erp-btn-secondary justify-center" :disabled="busy" @click="backToSignIn">Back</button>
    </form>

    <form v-else class="flex flex-col gap-4" novalidate @submit.prevent="submit">
      <NoticeBanner v-if="problem" kind="error">{{ problem }}</NoticeBanner>
      <NoticeBanner v-else-if="session.state.signedOutMessage" kind="info">{{ session.state.signedOutMessage }}</NoticeBanner>
      <FormField label="Username or email" for="identifier" :error="errors.identifier">
        <input id="identifier" v-model="form.identifier" class="erp-input" autocomplete="username" autofocus maxlength="150" />
      </FormField>
      <FormField label="Password" for="password" :error="errors.password">
        <div class="relative">
          <input id="password" v-model="form.password" :type="showPassword ? 'text' : 'password'" class="erp-input w-full pr-10" autocomplete="current-password" maxlength="200" />
          <button type="button" class="absolute top-1/2 right-2.5 -translate-y-1/2 border-0 bg-transparent p-1 text-erp-muted hover:text-erp-text" :aria-label="showPassword ? 'Hide the password' : 'Show the password'" @click="showPassword = !showPassword">
            <EyeOff v-if="showPassword" :size="16" aria-hidden="true" /><Eye v-else :size="16" aria-hidden="true" />
          </button>
        </div>
      </FormField>
      <button type="submit" class="erp-btn erp-btn-primary w-full justify-center" :disabled="busy">{{ busy ? 'Signing in…' : 'Sign in' }}</button>
      <p class="m-0 text-xs text-erp-muted">Forgot your password? <RouterLink to="/sign-in/forgot" class="erp-link font-semibold">Get a reset link</RouterLink></p>
      <p class="m-0 text-[11px] leading-relaxed text-erp-subtle">
        After {{ rules.lockoutAttempts }} wrong passwords the account waits {{ rules.lockoutMinutes }} minutes. You stay signed in on this device for
        {{ rules.refreshDays }} days unless you sign out or stay away for {{ rules.idleMinutes }} minutes.
      </p>
    </form>
  </AuthShell>
</template>
