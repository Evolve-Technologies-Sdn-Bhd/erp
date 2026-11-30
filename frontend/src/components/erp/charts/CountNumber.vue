<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { PACE, reducedMotion } from './chartKit'

/** A number that counts to each new value (MES CountNumber). Whole targets count in whole steps. */
const props = withDefaults(defineProps<{ value?: number; format: (v: number) => string }>(), { value: 0 })

const shown = ref(props.value)
let raf = 0
watch(
  () => props.value,
  (to) => {
    cancelAnimationFrame(raf)
    if (reducedMotion() || typeof requestAnimationFrame !== 'function') {
      shown.value = to
      return
    }
    const from = shown.value
    const start = performance.now()
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / (420 * PACE))
      shown.value = from + (to - from) * (1 - (1 - p) ** 3)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  },
)
onBeforeUnmount(() => cancelAnimationFrame(raf))
const text = computed(() => props.format(Number.isInteger(props.value) ? Math.round(shown.value) : shown.value))
</script>

<template>
  <span>{{ text }}</span>
</template>
