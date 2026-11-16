<template>
    <div v-if="admin" class="mb-4" aria-label="Administrasi hierarchy">
        <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap gap-2"><button type="button" :disabled="locked || !hierarchy || loading" class="rounded-sm border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50" @click="editor.open('create', 'GROUP')">Create GROUP</button><button type="button" :disabled="locked || !hierarchy || loading" class="rounded-sm border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50" @click="editor.open('create', 'LEAF')">Create LEAF</button></div>
            <div v-if="hierarchy?.rows.length && !locked" class="flex w-full items-center gap-2 sm:w-auto">
                <label for="hierarchy-edit-node" class="sr-only">Pilih node untuk Edit Metadata</label>
                <select id="hierarchy-edit-node" v-model="selectedId" :disabled="loading" class="min-w-0 flex-1 rounded-sm border border-slate-300 p-1.5 text-sm sm:max-w-64"><option value="">Pilih node untuk diedit</option><option v-for="node in hierarchy.rows" :key="node.id" :value="node.id">{{ '— '.repeat(Math.min(node.depth, 12)) }}{{ node.name }} · {{ node.nodeKind }}</option></select>
                <button type="button" :disabled="!selectedNode || loading" class="shrink-0 rounded-sm border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50" @click="editor.open('edit', selectedNode.nodeKind, selectedNode)">Edit Metadata</button>
            </div>
        </div>
        <p v-if="state.message && state.phase === 'idle'" role="status" class="mt-2 text-sm text-green-800">{{ state.message }}</p>
        <Dialog :open="drawerOpen" class="relative z-50" @close="requestClose">
            <div class="fixed inset-0 bg-slate-950/50" aria-hidden="true"></div>
            <div class="fixed inset-0 flex justify-end">
                <DialogPanel tabindex="0" class="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl">
                    <header class="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
                        <div><DialogTitle class="text-lg font-semibold text-slate-900">{{ drawerTitle }}</DialogTitle><DialogDescription class="mt-1 text-sm text-slate-500">{{ state.mode === 'create' ? 'Tambahkan node. Policy aktif mungkin menjadi STALE.' : 'Edit metadata. Perubahan nama dapat membuat policy STALE.' }}</DialogDescription></div>
                        <button type="button" aria-label="Tutup drawer" :disabled="locked" class="rounded-sm px-2 py-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50" @click="editor.cancel">✕</button>
                    </header>
                    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div v-if="state.message && state.phase !== 'idle'" class="mt-3 rounded-sm border p-3 text-sm" :class="state.phase === 'idle' ? 'border-green-200 bg-green-50 text-green-800' : 'border-amber-200 bg-amber-50 text-amber-800'" :role="state.phase === 'idle' ? 'status' : 'alert'">{{ state.message }}</div>
        <div v-if="state.phase === 'uncertain' || state.phase === 'confirmed'" class="mt-3 space-y-1 break-words rounded-sm border border-slate-200 bg-slate-50 p-3 text-sm">
            <strong>Operasi tersimpan · {{ state.attempt?.operation }}</strong>
            <p v-if="state.nodeId">Node ID: {{ state.nodeId }}</p><p>Nama: {{ state.name || 'Tidak diubah' }}</p><p class="whitespace-pre-wrap">Deskripsi: {{ state.description || 'Kosong / tidak diubah' }}</p>
            <template v-if="state.mode === 'create'"><p>Jenis: {{ state.nodeKind }}</p><p>Parent ID: {{ state.parentId || 'ROOT' }}</p></template>
            <p>Hierarchy revision intent: {{ state.revision }}</p>
        </div>
        <div v-if="state.phase === 'uncertain'" class="mt-3"><button type="button" :disabled="state.busy" class="rounded-sm border border-amber-400 px-3 py-2 text-sm disabled:opacity-50" @click="editor.retry">{{ state.busy ? 'Memeriksa...' : 'Retry intent yang sama' }}</button></div>
        <button v-if="['conflict', 'confirmed'].includes(state.phase)" type="button" :disabled="state.busy" class="mt-3 rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.reload">Refresh dan tinjau ulang</button>
        <form v-if="state.mode && !['uncertain', 'blocked', 'confirmed'].includes(state.phase)" class="space-y-3" @submit.prevent="editor.submit">
            <p class="text-xs text-slate-500">Hierarchy revision: {{ state.revision }}<template v-if="state.mode === 'edit'"> · Node version: {{ state.nodeVersion }} · ID: {{ state.nodeId }}</template></p>
            <fieldset :disabled="locked || loading" class="space-y-3 disabled:opacity-60">
                <div v-if="state.mode === 'create'" class="space-y-3">

                    <div><label for="hierarchy-parent" class="block text-sm font-medium">Parent GROUP {{ state.nodeKind === 'LEAF' ? '*' : '(opsional)' }}</label><select id="hierarchy-parent" v-model="state.parentId" :aria-invalid="!!state.errors.parentId" aria-describedby="hierarchy-parent-error" class="mt-1 w-full rounded-sm border border-slate-300 p-2 text-sm"><option value="">{{ state.nodeKind === 'LEAF' ? 'Pilih parent GROUP' : 'ROOT (tanpa parent)' }}</option><option v-for="node in parents" :key="node.id" :value="node.id">{{ parentPath(node) }}</option></select><p v-if="state.errors.parentId" id="hierarchy-parent-error" class="mt-1 text-sm text-red-700">{{ state.errors.parentId }}</p></div>
                </div>
                <div><label for="hierarchy-name" class="block text-sm font-medium">Nama *</label><input id="hierarchy-name" v-model="state.name" required maxlength="120" :aria-invalid="!!state.errors.name" aria-describedby="hierarchy-name-error" class="mt-1 w-full rounded-sm border border-slate-300 p-2 text-sm"><p v-if="state.errors.name" id="hierarchy-name-error" class="mt-1 text-sm text-red-700">{{ state.errors.name }}</p></div>
                <div><label for="hierarchy-description" class="block text-sm font-medium">Deskripsi</label><textarea id="hierarchy-description" v-model="state.description" maxlength="500" rows="2" :aria-invalid="!!state.errors.description" aria-describedby="hierarchy-description-error" class="mt-1 w-full rounded-sm border border-slate-300 p-2 text-sm" /><p v-if="state.errors.description" id="hierarchy-description-error" class="mt-1 text-sm text-red-700">{{ state.errors.description }}</p></div>
            </fieldset>
            <div class="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button type="button" :disabled="locked" class="rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.cancel">Batal</button>
                <button type="submit" :disabled="locked || loading" class="rounded-sm bg-slate-800 px-4 py-2 text-sm text-white disabled:opacity-50">{{ state.busy ? 'Menyimpan...' : state.mode === 'create' ? `Buat ${state.nodeKind}` : 'Simpan perubahan' }}</button>
            </div>
        </form>
                    </div>
                </DialogPanel>
            </div>
        </Dialog>
    </div>
</template>
<script setup>
import { computed, reactive, ref, onMounted, onUnmounted } from 'vue';
import { Dialog, DialogPanel, DialogTitle, DialogDescription } from '@headlessui/vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth.js';
import { canAdministerHierarchy, eligibleHierarchyParents, postHierarchyAttempt } from '../../services/allocation-hierarchy-admin.js';
import { createHierarchyEditor, initialHierarchyEditor } from '../../services/allocation-hierarchy-editor.js';
const props = defineProps({ hierarchy: { type: Object, default: null }, loading: Boolean, refresh: { type: Function, required: true } });
const auth = useAuthStore(), router = useRouter();
const admin = computed(() => canAdministerHierarchy(auth));
const state = reactive(initialHierarchyEditor()), selectedId = ref('');
const selectedNode = computed(() => props.hierarchy?.rows.find(n => n.id === selectedId.value));
const parents = computed(() => eligibleHierarchyParents(props.hierarchy));
const locked = computed(() => state.busy || ['conflict', 'uncertain', 'blocked', 'confirmed', 'forbidden', 'submitting'].includes(state.phase));
const drawerOpen = computed(() => !!state.mode || state.phase === 'blocked');
const drawerTitle = computed(() => state.mode === 'create' ? `Buat ${state.nodeKind}` : state.mode === 'edit' ? 'Edit Metadata' : 'Status pemulihan');
const editor = createHierarchyEditor({ state, auth, router, hierarchy: () => props.hierarchy, refresh: props.refresh, post: postHierarchyAttempt,
    storage: { getItem: key => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value), removeItem: key => sessionStorage.removeItem(key) } });
function requestClose() { if (!locked.value) editor.cancel(); }
function parentPath(node) { const names = [node.name]; let p = node.parentId; const seen = new Set([node.id]); while (p && !seen.has(p)) { seen.add(p); const parent = props.hierarchy?.rows.find(n => n.id === p); if (!parent) break; names.unshift(parent.name); p = parent.parentId; } return names.join(' / '); }
onMounted(editor.restore);
onUnmounted(editor.dispose);
</script>
