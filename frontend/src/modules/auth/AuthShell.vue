<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import BrandMark from '@/components/erp/BrandMark.vue'
import { useSession } from '@/composables/useSession'
import { BUSINESS_TIMEZONE } from '@/utils/format'

/**
 * The frame of the sign-in pages (sign in, two-factor, forgot and reset password). Since 8 Dec 2026 it follows the
 * MES sign-in: on a wide screen a graphite panel with a warm glow and film grain on the left, the logo at its top and a
 * large clock with the day at its bottom; the form alone, centred, on the right. On a phone the panel is left out and
 * the logo sits above the form.
 */
withDefaults(defineProps<{ width?: 'narrow' | 'wide' }>(), { width: 'narrow' })

const { now } = useSession()
const time = (d: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: BUSINESS_TIMEZONE }).format(d)
const day = (d: Date) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: BUSINESS_TIMEZONE }).format(d)
const clock = ref(time(now()))
const date = ref(day(now()))
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    clock.value = time(now())
    date.value = day(now())
  }, 10_000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="auth-shell flex min-h-screen bg-erp-card p-2">
    <!-- The panel (wide screens) -->
    <aside class="auth-panel relative hidden w-1/2 shrink-0 flex-col justify-between overflow-hidden rounded-[18px] p-8 lg:flex">
      <div class="relative z-10"><img src="/images/logo/zora-pro-erp-dark.svg" alt="Zora Pro ERP" class="h-9 w-auto" /></div>
      <div class="relative z-10">
        <div class="auth-clock" aria-hidden="true">{{ clock }}</div>
        <div class="auth-date mt-2">{{ date }}</div>
      </div>
    </aside>

    <!-- The form -->
    <main class="flex grow flex-col">
      <div class="flex h-12 items-center px-4 lg:hidden"><BrandMark :size="30" /></div>
      <div class="flex grow items-center justify-center px-6 py-10">
        <section class="flex w-full flex-col gap-5" :class="width === 'wide' ? 'max-w-[440px]' : 'max-w-[360px]'">
          <slot />
        </section>
      </div>
    </main>
  </div>
</template>

<style scoped>
.auth-panel {
  background:
    radial-gradient(45% 40% at 78% 12%, var(--auth-glow-soft) 0%, transparent 70%),
    radial-gradient(70% 65% at 62% 28%, var(--auth-glow) 0%, transparent 72%),
    radial-gradient(110% 80% at 0% 100%, var(--auth-panel-deep) 0%, transparent 75%),
    var(--auth-panel);
}
/* The MES film grain, over the glow */
.auth-panel::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--erp-grain);
  opacity: 0.4;
  mix-blend-mode: overlay;
  pointer-events: none;
}
.auth-clock {
  font-family: var(--erp-font-display);
  font-size: clamp(72px, 9vw, 128px);
  font-weight: 600;
  line-height: 0.9;
  letter-spacing: -0.04em;
  color: var(--auth-on-panel);
  font-variant-numeric: tabular-nums;
}
.auth-date {
  font-size: 14px;
  font-weight: 500;
  color: var(--auth-on-panel-soft);
}
</style>

<style>
/* Not scoped: the forms inside the frame take the panel's graphite for their main button, as the MES sign-in does. */
.auth-shell .erp-btn-primary {
  height: 40px;
  background: var(--auth-panel);
}
.auth-shell .erp-btn-primary:not(:disabled):hover {
  background: var(--auth-panel-deep);
}
.auth-shell .erp-input {
  height: 40px;
}
</style>
