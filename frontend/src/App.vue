<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ConfirmDialog from 'primevue/confirmdialog'
import { useToast } from 'primevue/usetoast'
import { onApiError } from '@/api/http'
import ErpToast from '@/components/erp/ErpToast.vue'
import ModuleHomeLayout from '@/components/erp/ModuleHomeLayout.vue'
import ModuleLayout from '@/components/erp/ModuleLayout.vue'
import { pageVersion } from '@/composables/usePageRefresh'
import { useSession } from '@/composables/useSession'
import { requiredPermission } from '@/modules/common/access'
import NoAccessView from '@/modules/common/NoAccessView.vue'
import TourLayer from '@/tours/TourLayer.vue'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const session = useSession()

// Every API error becomes a toast unless the caller asked for silence (validation errors also show inline).
// A page loading several things at once can fail the same way several times: the same message shows once.
const recentToasts = new Map<string, number>()
onApiError((error) => {
  // 403 is a permission the person lacks; 409 a business rule with its reason in the detail (no email on file, a
  // locked document …), which "Not allowed" would make look like a missing permission (4 Dec 2026).
  const summary = error.status === 403 ? 'Not allowed' : error.status === 409 ? 'Cannot be done' : error.status === 404 ? 'Not found' : 'Something went wrong'
  const key = `${summary}|${error.message}`
  const now = Date.now()
  if ((recentToasts.get(key) ?? 0) > now - 5000) return
  recentToasts.set(key, now)
  toast.add({ severity: 'error', summary, detail: error.message, life: 6000 })
})

// A page the person's roles do not open shows the no-access page instead, checked again on every user switch.
const blocked = computed(() => {
  const permission = requiredPermission(route)
  return !!permission && !!session.state.me && !session.can(permission)
})

onMounted(() => void session.start())

// Sign-in mode: nobody signed in on this device → the sign-in page, coming back to where they were; signed in → away from it.
watch(
  () => [session.state.ready, session.state.signedOut, route.fullPath] as const,
  async ([ready, signedOut]) => {
    if (!ready || session.state.mode !== 'jwt') return
    await router.isReady() // the first URL, not the router's starting '/'
    if (signedOut && !route.meta.public) void router.replace({ path: '/sign-in', query: route.path === '/' ? {} : { next: route.fullPath } })
    else if (!signedOut && route.path === '/sign-in') void router.replace(typeof route.query.next === 'string' ? route.query.next : '/')
  },
)
const showPage = computed(() => !(session.state.mode === 'jwt' && session.state.signedOut && !route.meta.public))

const layout = computed(() => {
  if (route.meta.layout === 'module') return ModuleLayout
  if (route.meta.layout === 'module-home') return ModuleHomeLayout
  return null
})

// Re-mount the page when the dev user changes, so it loads data as the new user, and when it asks to be drawn again.
const pageKey = computed(() => `${session.state.version}:${pageVersion.value}:${route.path}`)
</script>

<template>
  <ErpToast />
  <ConfirmDialog class="erp-dialog" :style="{ width: '460px' }" />
  <!-- Guided tours and Help, over every page -->
  <TourLayer v-if="session.state.ready" />

  <div v-if="session.state.error" class="flex min-h-screen items-center justify-center bg-erp-bg p-8">
    <div class="erp-card flex max-w-md flex-col items-center gap-3 px-8 py-10 text-center">
      <h1 class="m-0 text-lg font-bold">Zora Pro ERP cannot start</h1>
      <p class="m-0 text-[13px] text-erp-muted">{{ session.state.error }}</p>
      <button type="button" class="erp-btn erp-btn-secondary" @click="session.start()">Try again</button>
    </div>
  </div>

  <div v-else-if="!session.state.ready" class="flex min-h-screen items-center justify-center bg-erp-bg text-[13px] text-erp-muted">
    Loading…
  </div>

  <template v-else-if="showPage">
    <NoAccessView v-if="blocked" :key="pageKey" />
    <component :is="layout" v-else-if="layout">
      <RouterView :key="pageKey" />
    </component>
    <RouterView v-else :key="pageKey" />
  </template>
</template>
