<template>
    <div class="mx-auto max-w-6xl space-y-5">
        <header class="flex flex-wrap items-start justify-between gap-3">
            <div><h1 class="text-xl font-semibold text-slate-800">Allocation Settings</h1>
                <p class="mt-1 text-sm text-slate-500">Kelola hierarchy dan lihat snapshot Allocation Policy.</p></div>
            <button v-if="permitted" type="button" :disabled="state.loading" class="rounded-sm border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50" @click="workspace.refresh">{{ state.loading ? 'Memuat...' : 'Refresh' }}</button>
        </header>
        <div v-if="!permitted || state.accessDenied" role="alert" class="rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-800">Akses ditolak. Allocation Settings hanya tersedia untuk ADMIN dan FINANCE.</div>
        <template v-else>
            <p v-if="state.loading" role="status" class="text-sm text-slate-500">Memuat Allocation Settings...</p>
            <section class="rounded-sm border border-slate-200 bg-white p-4">
                <h2 class="mb-1 font-semibold text-slate-800">Allocation Hierarchy</h2>
                <p class="mb-3 text-sm text-slate-500">Struktur GROUP dan LEAF beserta metadata.</p>
            <AllocationHierarchyAdmin v-if="auth.user?.role === 'ADMIN'" :key="auth.sessionEpoch" :hierarchy="state.hierarchy" :loading="state.loading" :refresh="workspace.refresh" />
                <p v-if="state.errors.hierarchy" role="alert" class="text-sm text-red-700">{{ state.errors.hierarchy }}</p>
                <template v-else-if="state.hierarchy">
                    <p class="mb-3 text-sm text-slate-600">Hierarchy revision: <strong>{{ state.hierarchy.hierarchyRevision }}</strong></p>
                    <p v-if="!state.hierarchy.rows.length" class="text-sm text-slate-500">Belum ada Allocation hierarchy.</p>
                    <ul v-else class="space-y-2" aria-label="Allocation hierarchy">
                        <li v-for="node in state.hierarchy.rows" :key="node.id" :class="node.nodeKind === 'GROUP' ? 'border-slate-300 bg-slate-50' : 'border-slate-200 bg-white'" class="overflow-x-auto rounded-sm border px-3 py-2 text-sm">
                            <div :style="{ paddingLeft: `${Math.min(node.depth, 12) * 16}px` }" class="border-l-2 border-slate-200 pl-2">
                                <div class="flex flex-wrap justify-between gap-2"><strong>{{ node.depth ? '↳ ' : '' }}{{ node.name }}</strong><span class="rounded-sm border border-slate-200 bg-white px-1.5 py-0.5 text-xs">{{ node.nodeKind }} · {{ node.status }}</span></div>
                                <p v-if="node.description" class="mt-1 whitespace-pre-wrap break-words text-slate-600">{{ node.description }}</p>
                                <div class="mt-1 break-all text-xs text-slate-500">ID: {{ node.id }}</div>
                                <div class="break-all text-xs text-slate-500">Parent: {{ node.parentId ?? 'ROOT' }} · Level {{ node.depth }} · Node metadata version: {{ node.version }}</div>
                            </div>
                        </li>
                    </ul>
                </template>
            </section>
            <section class="rounded-sm border border-slate-200 bg-white p-4">
                <h2 class="mb-3 font-semibold text-slate-800">Active Allocation Policy</h2>
                <p v-if="state.errors.active" role="alert" class="text-sm text-red-700">{{ state.errors.active }}</p>
                <template v-else-if="state.active">
                    <div class="mb-4 rounded-sm border p-3 text-sm" :class="state.active.policyState.state === 'STALE' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-700'">
                        <strong>{{ state.active.policyState.state }}</strong>
                        <p v-if="state.active.policyState.state === 'CURRENT'">Konfigurasi policy sesuai dengan hierarchy revision saat pembacaan.</p>
                        <p v-else-if="state.active.policyState.state === 'STALE'" role="alert">Policy historis tidak sesuai revision hierarchy saat ini. Cash In dapat diblokir sampai policy yang kompatibel diaktifkan.</p>
                        <p v-else>Belum ada policy aktif.</p>
                        <p>Hierarchy revision (active policy read): {{ state.active.policyState.hierarchyRevision }}</p>
                        <p>Active hierarchy revision: {{ state.active.policyState.activeHierarchyRevision ?? '—' }}</p>
                    </div>
                    <AllocationPolicySnapshot v-if="state.active.policy" :policy="state.active.policy" />
                </template>
            </section>
            <AllocationPolicyAdmin v-if="auth.user?.role === 'ADMIN'" :key="auth.sessionEpoch" :hierarchy="state.hierarchy" :versions="state.versions" :loading="state.loading" :refresh="workspace.refresh" />
            <section class="rounded-sm border border-slate-200 bg-white p-4">
                <h2 class="mb-3 font-semibold text-slate-800">Policy Version History</h2>
                <p class="mb-3 text-xs text-slate-500">Nama snapshot historis dipertahankan. Setiap bagian dibaca terpisah; Refresh untuk membaca konfigurasi terbaru.</p>
                <p v-if="state.errors.versions" role="alert" class="text-sm text-red-700">{{ state.errors.versions }}</p>
                <template v-else-if="state.versions">
                    <p v-if="!state.versions.length" class="text-sm text-slate-500">Belum ada policy version.</p>
                    <ul v-else class="space-y-2">
                        <li v-for="policy in state.versions" :key="policy.id" class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 text-sm">
                            <div><strong>Version {{ policy.version }} · {{ policy.name }}</strong>
                                <span v-if="state.active?.policyState.activePolicyId === policy.id && state.active?.policyState.activeVersion === policy.version" class="ml-2 text-xs font-semibold text-blue-700">ACTIVE ({{ state.active.policyState.state }})</span>
                                <p class="text-xs text-slate-500">{{ formatSettingsWib(policy.createdAt) }}</p></div>
                            <button type="button" :disabled="state.loading" class="rounded-sm border border-slate-300 px-3 py-1.5 text-xs disabled:opacity-50" @click="workspace.inspect(policy.version)">Lihat snapshot {{ policy.version }}</button>
                        </li>
                    </ul>
                    <div v-if="state.selectedVersion !== null" class="mt-4 border-t border-slate-200 pt-4">
                        <h3 class="mb-3 text-sm font-semibold">Historical snapshot · Version {{ state.selectedVersion }}</h3>
                        <p v-if="state.detailLoading" role="status" class="text-sm text-slate-500">Memuat snapshot...</p>
                        <p v-else-if="state.detailError" role="alert" class="text-sm text-red-700">{{ state.detailError }}</p>
                        <AllocationPolicySnapshot v-else-if="state.detail" :policy="state.detail" />
                    </div>
                </template>
            </section>
        </template>
    </div>
</template>

<script setup>
import { computed, reactive, onMounted, onUnmounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import AllocationPolicyAdmin from '../components/allocations/AllocationPolicyAdmin.vue';
import AllocationHierarchyAdmin from '../components/allocations/AllocationHierarchyAdmin.vue';
import AllocationPolicySnapshot from '../components/allocations/AllocationPolicySnapshot.vue';
import { allocationSettingsReader } from '../services/allocation-settings.js';
import { canReadAllocationSettings } from '../services/allocation-settings-access.js';
import { createAllocationSettingsWorkspace, initialAllocationSettingsState } from '../services/allocation-settings-workspace.js';
import { formatSettingsWib } from '../utils/allocation-settings-format.js';

const auth = useAuthStore();
const router = useRouter();
const permitted = computed(() => canReadAllocationSettings(auth));
const state = reactive(initialAllocationSettingsState());
const workspace = createAllocationSettingsWorkspace({ state, auth, router, reader: allocationSettingsReader });
watch(() => [auth.sessionEpoch, auth.isAuthenticated], workspace.sessionChanged, { flush: 'sync' });
onMounted(workspace.refresh);
onUnmounted(workspace.dispose);
</script>
