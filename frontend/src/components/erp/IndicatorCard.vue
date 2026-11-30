<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight, X } from '@lucide/vue'
import type { BoardCard } from '@/api/boards'
import IndicatorBody from '@/components/erp/IndicatorBody.vue'
import { formatMonthName } from '@/utils/format'

/**
 * One chart on a module home's column board (RPT-035): a table, a list, horizontal bars or monthly columns, drawn with
 * plain HTML so no chart library is needed. Module-neutral: the module's colours come from the theme tokens.
 */
const props = defineProps<{ card: BoardCard; cols: 2 | 3; first: boolean; last: boolean; editable: boolean }>()
const emit = defineEmits<{ remove: []; move: [by: -1 | 1] }>()

const title = computed(() => (props.card.month ? `${props.card.title} · ${formatMonthName(props.card.month)}` : props.card.title))

const isEmpty = computed(() => {
  const d = props.card.data
  if (!d) return false
  if (d.kind === 'table') return d.rows.length === 0
  if (d.kind === 'list') return d.items.length === 0
  if (d.kind === 'bars') return d.rows.length === 0
  if (d.kind === 'chart') return d.categories.length === 0
  return d.points.every((p) => Number(p.value) === 0)
})
</script>

<template>
  <!-- A table takes two cards' height, and in 3 columns two columns' width, so its columns stay readable. -->
  <section
    class="group/card erp-card relative flex min-w-0 flex-col gap-4 px-5 pt-5 pb-5"
    :class="card.wide ? (cols === 3 ? 'col-span-2 row-span-2 max-lg:col-span-1' : 'row-span-2') : ''"
    :aria-label="title"
  >
    <div class="flex items-start justify-between gap-3">
      <h2 class="m-0 text-base leading-tight font-semibold tracking-[-0.015em]">{{ title }}</h2>
      <RouterLink v-if="card.link" :to="card.link.to" class="erp-link shrink-0 text-[13px] font-medium whitespace-nowrap">{{ card.link.label }}</RouterLink>
    </div>

    <!-- Move and remove: a small bar on the card's top edge, shown on hover, keyboard focus or a touch screen, so the
         header keeps its layout. -->
    <div
      v-if="editable"
      class="absolute -top-3 right-4 flex items-center gap-0.5 rounded-full border border-erp-border bg-erp-card px-1 py-0.5 opacity-0 shadow-sm transition-opacity group-hover/card:opacity-100 group-focus-within/card:opacity-100 pointer-coarse:opacity-100"
    >
      <button
        type="button"
        class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-erp-muted hover:bg-erp-head hover:text-erp-text disabled:hidden"
        :disabled="first"
        :aria-label="`Move ${card.title} earlier`"
        @click="emit('move', -1)"
      >
        <ChevronLeft :size="14" />
      </button>
      <button
        type="button"
        class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-erp-muted hover:bg-erp-head hover:text-erp-text disabled:hidden"
        :disabled="last"
        :aria-label="`Move ${card.title} later`"
        @click="emit('move', 1)"
      >
        <ChevronRight :size="14" />
      </button>
      <button
        type="button"
        class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-erp-muted hover:bg-erp-head hover:text-note-error-text"
        :aria-label="`Remove ${card.title}`"
        @click="emit('remove')"
      >
        <X :size="14" />
      </button>
    </div>

    <p v-if="card.failed" class="m-0 text-[13px] text-note-error-text">{{ card.failed }}</p>
    <p v-else-if="!card.data || isEmpty" class="m-0 text-[13px] text-erp-muted">{{ card.empty }}</p>

    <IndicatorBody v-else-if="card.data.kind !== 'chart'" :data="card.data" :title="title" />

    <p v-if="card.note && !card.failed" class="m-0 text-xs text-erp-muted">{{ card.note }}</p>
  </section>
</template>
