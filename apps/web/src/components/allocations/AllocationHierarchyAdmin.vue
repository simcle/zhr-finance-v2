<template>
    <div v-if="admin" class="hierarchy-admin mb-4" aria-label="Administrasi hierarchy">
        <div class="hierarchy-toolbar flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap gap-2"><button type="button" :disabled="locked || !hierarchy || loading" class="rounded-sm border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50" @click="editor.open('create', 'GROUP')">Create GROUP</button><button type="button" :disabled="locked || !hierarchy || loading" class="rounded-sm border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50" @click="editor.open('create', 'LEAF')">Create LEAF</button></div>
            <div v-if="hierarchy?.rows.length && !locked" class="hierarchy-edit-toolbar flex w-full items-end gap-2 sm:w-auto">
                <div class="hierarchy-edit-select min-w-0 flex-1">
                    <AppSelect id="hierarchy-edit-node" :title="selectedNode ? `${parentPath(selectedNode)} · ${selectedNode.nodeKind}` : 'Pilih Allocation'" v-model="selectedId" label="Pilih node untuk Edit Metadata" placeholder="Pilih Allocation" :options="editOptions" :disabled="loading" />
                </div>
                <button type="button" :disabled="!selectedNode || loading" class="shrink-0 rounded-sm border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50" @click="editor.open('edit', selectedNode.nodeKind, selectedNode)">Edit Metadata</button>
            </div>
        </div>
        <p v-if="state.message && state.phase === 'idle'" role="status" class="mt-2 text-sm text-green-800">{{ state.message }}</p>
        <Dialog :open="drawerOpen" class="relative z-50" @close="requestClose">
            <div class="fixed inset-0 bg-slate-950/50" aria-hidden="true"></div>
            <div class="hierarchy-dialog-positioner fixed inset-0 flex items-center justify-center p-4">
                <DialogPanel class="hierarchy-drawer flex w-full max-w-[600px] flex-col border border-slate-200 bg-white shadow-xl">
                    <header class="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
                        <div><DialogTitle class="text-lg font-semibold text-slate-900">{{ drawerTitle }}</DialogTitle><DialogDescription class="mt-1 text-sm text-slate-500">{{ state.mode === 'create' ? 'Tambahkan node. Policy aktif mungkin menjadi STALE.' : 'Edit nama atau deskripsi tanpa mengubah struktur maupun kompatibilitas policy.' }}</DialogDescription></div>
                        <button type="button" aria-label="Tutup drawer" :disabled="locked" class="rounded-sm px-2 py-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50" @click="editor.cancel">✕</button>
                    </header>
                    <div class="hierarchy-drawer-body min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div v-if="state.message && state.phase !== 'idle'" class="mt-3 rounded-sm border p-3 text-sm" :class="state.phase === 'idle' ? 'border-green-200 bg-green-50 text-green-800' : 'border-amber-200 bg-amber-50 text-amber-800'" :role="state.phase === 'idle' ? 'status' : 'alert'">{{ state.message }}</div>
        <div v-if="state.phase === 'uncertain' || state.phase === 'confirmed'" class="mt-3 space-y-1 break-words rounded-sm border border-slate-200 bg-slate-50 p-3 text-sm">
            <strong>Operasi tersimpan · {{ state.attempt?.operation }}</strong>
            <p v-if="state.nodeId">Node ID: {{ state.nodeId }}</p><p>Nama: {{ state.name || 'Tidak diubah' }}</p><p class="whitespace-pre-wrap">Deskripsi: {{ state.description || 'Kosong / tidak diubah' }}</p>
            <template v-if="state.mode === 'create'"><p>Jenis: {{ state.nodeKind }}</p><p>Parent ID: {{ state.parentId || 'ROOT' }}</p></template>
            <p>Hierarchy revision intent: {{ state.revision }}</p>
        </div>
        <div v-if="state.phase === 'uncertain'" class="mt-3"><button type="button" :disabled="state.busy" class="rounded-sm border border-amber-400 px-3 py-2 text-sm disabled:opacity-50" @click="editor.retry">{{ state.busy ? 'Memeriksa...' : 'Retry intent yang sama' }}</button></div>
        <button v-if="['conflict', 'confirmed'].includes(state.phase)" type="button" :disabled="state.busy" class="mt-3 rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.reload">Refresh dan tinjau ulang</button>
        <form v-if="state.mode && !['uncertain', 'blocked', 'confirmed'].includes(state.phase)" class="hierarchy-drawer-form space-y-3" @submit.prevent="editor.submit">
            <p class="text-xs text-slate-500">Hierarchy revision: {{ state.revision }}<template v-if="state.mode === 'edit'"> · Node version: {{ state.nodeVersion }} · ID: {{ state.nodeId }}</template></p>
            <fieldset :disabled="locked || loading" class="space-y-3 disabled:opacity-60">
                <div v-if="state.mode === 'create'" class="space-y-3">

                    <div class="hierarchy-parent-select"><AppSelect id="hierarchy-parent" v-model="state.parentId" :label="`Parent GROUP ${state.nodeKind === 'LEAF' ? '*' : '(opsional)'}`" placeholder="Pilih parent GROUP" :options="parentOptions" :disabled="locked || loading" role="group" aria-label="Parent GROUP" :aria-invalid="!!state.errors.parentId" aria-describedby="hierarchy-parent-error" /><p v-if="state.errors.parentId" id="hierarchy-parent-error" class="mt-1 text-sm text-red-700">{{ state.errors.parentId }}</p></div>
                </div>
                <div><label for="hierarchy-name" class="block text-sm font-medium">Nama *</label><input id="hierarchy-name" v-model="state.name" required maxlength="120" :aria-invalid="!!state.errors.name" aria-describedby="hierarchy-name-error" class="mt-1 w-full rounded-sm border border-slate-300 p-2 text-sm"><p v-if="state.errors.name" id="hierarchy-name-error" class="mt-1 text-sm text-red-700">{{ state.errors.name }}</p></div>
                <div><label for="hierarchy-description" class="block text-sm font-medium">Deskripsi</label><textarea id="hierarchy-description" v-model="state.description" maxlength="500" rows="2" :aria-invalid="!!state.errors.description" aria-describedby="hierarchy-description-error" class="mt-1 w-full rounded-sm border border-slate-300 p-2 text-sm" /><p v-if="state.errors.description" id="hierarchy-description-error" class="mt-1 text-sm text-red-700">{{ state.errors.description }}</p></div>
            </fieldset>
            <div class="hierarchy-drawer-actions flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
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
import AppSelect from '../ui/AppSelect.vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth.js';
import { canAdministerHierarchy, eligibleHierarchyParents, postHierarchyAttempt } from '../../services/allocation-hierarchy-admin.js';
import { createHierarchyEditor, initialHierarchyEditor } from '../../services/allocation-hierarchy-editor.js';
const props = defineProps({ hierarchy: { type: Object, default: null }, loading: Boolean, refresh: { type: Function, required: true } });
const auth = useAuthStore(), router = useRouter();
const admin = computed(() => canAdministerHierarchy(auth));
const state = reactive(initialHierarchyEditor()), selectedId = ref('');
const selectedNode = computed(() => props.hierarchy?.rows.find(n => n.id === selectedId.value));
const editOptions = computed(() => (props.hierarchy?.rows ?? []).map(node => ({ value: node.id, label: `${parentPath(node)} · ${node.nodeKind}` })));
const parents = computed(() => eligibleHierarchyParents(props.hierarchy));
const parentOptions = computed(() => [
    ...(state.nodeKind === 'GROUP' ? [{ value: '', label: 'ROOT (tanpa parent)' }] : []),
    ...parents.value.map(node => ({ value: node.id, label: parentPath(node) }))
]);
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

<style scoped>
.hierarchy-drawer { border-radius: 0px; max-height: calc(100dvh - 32px); }
.hierarchy-drawer > header, .hierarchy-drawer-actions { border-radius: 0px; }
@media (min-width: 1024px) {
    .hierarchy-admin { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: 0 4px 12px #0f172a0d; }
    .hierarchy-edit-toolbar { flex: 1 1 420px; max-width: 560px; min-width: 0; }
    .hierarchy-edit-select :deep(.app-select-trigger) { height: var(--control-height); border-radius: 5px; }
    .hierarchy-edit-select :deep(.app-select-trigger:focus) { border: 2px solid var(--color-primary); padding-inline: 11px; outline: none; box-shadow: none; }
    .hierarchy-edit-select :deep(.app-select-menu) { z-index: 40; max-width: 100%; }
    .hierarchy-edit-select :deep(li > span:first-child) { white-space: normal; overflow-wrap: anywhere; }
    .hierarchy-toolbar { gap: var(--space-3); align-items: center; }
    .hierarchy-admin button, .hierarchy-admin select { border-radius: 5px; min-height: var(--control-height); font-size: var(--secondary-size); }
    .hierarchy-admin select { height: var(--control-height); padding: 0 var(--space-3); background: var(--color-surface); }
    .hierarchy-admin select:focus { border: 2px solid var(--color-primary); padding-inline: calc(var(--space-3) - 1px); outline: none; box-shadow: none; }
    .hierarchy-admin button:focus-visible, .hierarchy-drawer button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .hierarchy-admin button:hover:not(:disabled) { background-color: var(--color-canvas); }
    .hierarchy-drawer { max-width: 600px; height: auto; max-height: calc(100dvh - 48px); box-shadow: 0 8px 24px #0f172a14; }
    .hierarchy-parent-select { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: 0 4px 12px #0f172a0d; }
    .hierarchy-parent-select :deep(.app-select-trigger) { height: var(--control-height); border-radius: 5px; }
    .hierarchy-parent-select :deep(.app-select-trigger:focus) { border: 2px solid var(--color-primary); padding-inline: 11px; outline: none; box-shadow: none; }
    .hierarchy-parent-select :deep([aria-invalid="true"] .app-select-trigger) { border-color: var(--color-danger); }
    .hierarchy-parent-select :deep(.app-select-menu) { max-height: min(240px, 30vh); z-index: 40; }
    .hierarchy-parent-select :deep(li > span:first-child) { white-space: normal; overflow-wrap: anywhere; }
    .hierarchy-drawer > header { flex-shrink: 0; padding: var(--space-4) var(--space-5); gap: var(--space-3); }
    .hierarchy-drawer > header h2 { font-size: 18px; line-height: 1.4; }
    .hierarchy-drawer > header p { font-size: var(--secondary-size); line-height: 1.6; }
    .hierarchy-drawer-body { padding: 0 var(--space-5); overscroll-behavior: contain; }
    .hierarchy-drawer-form { display: flex; flex-direction: column; padding-top: var(--space-4); }
    .hierarchy-drawer-form > p { overflow-wrap: anywhere; line-height: 1.6; }
    .hierarchy-drawer fieldset { min-width: 0; padding-bottom: var(--space-5); }
    .hierarchy-drawer label { font-size: var(--label-size); font-weight: 500; color: var(--color-text-secondary); }
    .hierarchy-drawer :is(input, select, textarea) { width: 100%; border: 1px solid var(--color-control-border); border-radius: 5px; background: var(--color-surface); font-size: var(--body-size); padding: 8px 12px; box-shadow: none; }
    .hierarchy-drawer :is(input, select) { height: var(--control-height); }
    .hierarchy-drawer textarea { min-height: 72px; resize: vertical; }
    .hierarchy-drawer :is(input, select, textarea)::placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); }
    .hierarchy-drawer :is(input, select, textarea):focus { border: 2px solid var(--color-primary); padding: 7px 11px; outline: none; box-shadow: none; }
    .hierarchy-drawer :is(input, select, textarea)[aria-invalid="true"] { border-color: var(--color-danger); }
    .hierarchy-drawer :is(input, select, textarea):disabled, .hierarchy-drawer fieldset:disabled :is(input, select, textarea) { background: var(--color-canvas); color: var(--color-text-muted); }
    .hierarchy-drawer button { min-height: var(--control-height); border-radius: 5px; font-size: var(--secondary-size); }
    .hierarchy-drawer button:disabled { cursor: not-allowed; }
    .hierarchy-drawer-actions { position: sticky; bottom: 0; margin-top: auto; padding: var(--space-4) 0; background: var(--color-surface); flex-shrink: 0; }
    .hierarchy-drawer [role="alert"] { font-size: var(--secondary-size); line-height: 1.6; }
}
</style>
