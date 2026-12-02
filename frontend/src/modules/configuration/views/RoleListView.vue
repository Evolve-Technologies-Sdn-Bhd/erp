<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Column from 'primevue/column'
import { Plus } from '@lucide/vue'
import DataList from '@/components/erp/DataList.vue'
import ListBox from '@/components/erp/ListBox.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import RowMenu from '@/components/erp/RowMenu.vue'
import { useLocalList } from '@/composables/useLocalList'
import { configRolesApi } from '../api/config'
import type { RoleListItem } from '../types'

/** A08 · Roles (CfgRoleList.html), in the shared list box since 2 Dec 2026. */
const roles = ref<RoleListItem[] | null>(null)
const canEdit = ref(false)
const loading = ref(true)
onMounted(async () => {
  try {
    const result = await configRolesApi.list()
    roles.value = result.items
    canEdit.value = result.canEdit
  } finally {
    loading.value = false
  }
})
const all = computed(() => roles.value ?? [])
const local = useLocalList(all, (r) => `${r.name} ${r.code} ${r.sees}`)
const count = local.count('role')
</script>

<template>
  <section class="flex min-w-0 grow flex-col gap-3.5">
    <PageHeader title="Roles" subtitle="A role is a set of permissions and a data scope. Users can hold several; they get the sum.">
      <template v-if="canEdit" #actions>
        <RouterLink to="/config/roles/new" class="erp-btn erp-btn-add"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add new role</RouterLink>
      </template>
    </PageHeader>

    <ListBox v-model:search="local.search.value" placeholder="Search role" :count="count">
      <div data-tour="list:roles">
        <DataList :rows="local.shown.value" :loading="loading" empty-text="No role matches.">
          <Column header="Role">
            <template #body="{ data: r }: { data: RoleListItem }">
              <RouterLink :to="`/config/roles/${r.id}`" class="erp-link font-semibold">{{ r.name }}</RouterLink>
              <div class="font-mono text-[11px] text-erp-muted">{{ r.code }}</div>
            </template>
          </Column>
          <Column header="Users" class="erp-col-num">
            <template #body="{ data: r }: { data: RoleListItem }"><span v-if="r.users">{{ r.users }}</span><span v-else class="text-note-warn-strong">None</span></template>
          </Column>
          <Column header="Permissions" class="erp-col-num" field="permissionsText" />
          <Column header="Sees" field="sees" />
          <Column header="Two-factor">
            <template #body="{ data: r }: { data: RoleListItem }"><span v-if="r.twoFactor">Required</span><span v-else class="text-erp-muted">—</span></template>
          </Column>
          <Column header="Kind">
            <template #body="{ data: r }: { data: RoleListItem }">
              <span class="rounded-xl bg-chip-draft-bg px-2.5 py-[3px] text-xs font-semibold text-chip-draft-text">{{ r.isStarter ? 'Starter' : 'Custom' }}</span>
            </template>
          </Column>
          <Column header="" header-class="w-[56px]">
            <template #body="{ data: r }: { data: RoleListItem }"><RowMenu :items="[{ label: 'Open', to: `/config/roles/${r.id}` }]" /></template>
          </Column>
        </DataList>
      </div>
      <template #footer>
        <div class="flex items-center justify-between">
          <span class="text-xs text-erp-muted">{{ count }}</span>
          <Pager v-if="local.matches.value.length > local.pageSize" :page="local.page.value" :page-size="local.pageSize" :total="local.matches.value.length" @change="(n: number) => (local.page.value = n)" />
        </div>
      </template>
    </ListBox>
    <p class="m-0 text-xs text-erp-muted">
      Starter roles come from how Purchase, Sales and Core work today. They can be changed; <strong class="text-erp-text">Reset to starter</strong> brings one back. Administrator always
      holds every permission.
    </p>
  </section>
</template>
