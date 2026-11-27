<template>
    <section v-if="admin" class="rounded-sm border border-slate-200 bg-white p-4" aria-labelledby="policy-admin-title">
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div><h2 id="policy-admin-title" class="font-semibold text-slate-800">Policy Editor</h2><p class="mt-1 text-sm text-slate-500">Atur share, periksa preview, lalu buat version. Aktivasi dilakukan terpisah.</p></div>
            <button type="button" :disabled="locked || loading || !hierarchy" class="rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.startCreate">Buat policy version</button>
        </div>
        <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
            <div class="policy-version-select min-w-0 flex-1"><AppSelect id="policy-activation-version" v-model="selectedVersionModel" label="Version untuk aktivasi" placeholder="Pilih version dari riwayat" :options="versionOptions" :disabled="locked || loading || !versions?.length" :title="versionOptions.find(option => option.value === selectedVersionModel)?.label" /></div>
            <button type="button" :disabled="!selectedVersionAvailable || locked || loading || !hierarchy" class="rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="beginActivation">Tinjau aktivasi</button>
        </div>
        <p v-if="versions && !versions.length" class="mt-2 text-sm text-slate-500">Belum ada version. Buat version sebelum aktivasi.</p>
        <p v-if="state.message && !drawerOpen" role="status" class="mt-3 text-sm text-green-800">{{ state.message }}</p>
        <Dialog :open="drawerOpen" class="relative z-50" @close="requestClose">
            <div class="fixed inset-0 bg-slate-950/50" aria-hidden="true"></div>
            <div class="fixed inset-0 flex justify-end"><DialogPanel tabindex="0" :class="{ 'policy-create-drawer': state.mode === 'create' }" class="policy-admin-drawer flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-xl">
                <header class="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3"><div><DialogTitle class="text-lg font-semibold text-slate-900">{{ state.mode === 'activate' ? 'Konfirmasi aktivasi policy' : 'Buat policy version' }}</DialogTitle><DialogDescription class="mt-1 text-sm text-slate-500">{{ state.mode === 'activate' ? 'Tinjau snapshot dan state aktif sebelum mengonfirmasi.' : 'Persentase berlaku dalam setiap kelompok sibling, bukan terhadap seluruh hierarchy.' }}</DialogDescription></div><button type="button" aria-label="Tutup policy drawer" :disabled="locked" class="rounded-sm px-2 py-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50" @click="requestClose">✕</button></header>
                <div class="policy-drawer-body min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                    <p v-if="state.busy" role="status" class="text-sm text-slate-500">Memproses permintaan...</p>
                    <div v-if="state.message" role="alert" class="rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{{ state.message }}</div>
                    <button v-if="['conflict','confirmed','load-error'].includes(state.phase)" type="button" :disabled="state.busy" class="rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.reload">Refresh dan tinjau ulang</button>
                    <div v-if="state.attempt" class="space-y-1 rounded-sm border border-slate-200 bg-slate-50 p-3 text-sm">
                        <strong>Intent tersimpan · {{ state.attempt.operation === 'CREATE_POLICY_VERSION' ? 'Create version' : `Aktivasi v${state.attempt.version}` }}</strong>
                        <p v-if="state.attempt.body.input">Policy: {{ state.attempt.body.input.name }}</p>
                        <p>Hierarchy revision: {{ state.attempt.body.expectedHierarchyRevision }}</p>
                        <p v-if="state.attempt.operation === 'ACTIVATE_POLICY'">Active version intent: {{ state.attempt.body.expectedActiveVersion ?? 'NONE' }} · Activation revision: {{ state.attempt.body.expectedActivationRevision }}</p>
                        <ul v-if="state.attempt.body.input" class="max-h-48 overflow-y-auto"><li v-for="share in state.attempt.body.input.shares" :key="share.allocationId" class="break-all">{{ share.allocationId }} · {{ formatBasisPoints(share.basisPoints) }}</li></ul>
                    </div>
                    <button v-if="state.phase === 'uncertain'" type="button" :disabled="state.busy" class="rounded-sm border border-amber-400 px-3 py-2 text-sm disabled:opacity-50" @click="editor.retry">Retry intent yang sama</button>
                    <form v-if="state.mode === 'create' && state.context && !recovery" class="policy-create-form space-y-4" novalidate @submit.prevent="submitCreate">
                        <fieldset :disabled="locked || loading" class="space-y-4 disabled:opacity-60">
                            <p class="text-xs text-slate-500">Hierarchy revision {{ state.context.hierarchyRevision }} · Last version {{ state.context.lastVersion }}</p>
                            <div><label for="policy-name" class="block text-sm font-medium">Nama policy *</label><input id="policy-name" v-model="state.name" required maxlength="120" :aria-invalid="!!fieldError('name')" @blur="touched.name = true" aria-describedby="policy-name-error" class="mt-1 w-full rounded-sm border border-slate-300 p-2 text-sm"><p v-if="fieldError('name')" id="policy-name-error" class="mt-1 text-sm text-red-700">{{ fieldError('name') }}</p></div>
                            <div v-if="validation.errors.hierarchy" role="alert" class="rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"><strong>Hierarchy perlu diperbaiki</strong><p>{{ validation.errors.hierarchy }} Perbaiki di Allocation Hierarchy, lalu Refresh policy editor.</p></div>
                            <div>
                                <h3 class="mb-2 text-sm font-semibold">Share hierarchy</h3>
                                <div v-if="siblingTotal('ROOT')" class="policy-root-total mb-2 rounded-sm border border-slate-200 bg-slate-50 p-2 text-xs" :class="totalTone(siblingTotal('ROOT'))"><strong>Sibling ROOT</strong> · {{ totalLabel(siblingTotal('ROOT')) }}</div>
                                <ul class="policy-share-tree space-y-2" aria-label="Share GROUP dan LEAF">
                                    <li v-for="node in validation.nodes" :key="node.id" :data-kind="node.nodeKind" :data-depth="node.depth" :style="{ marginLeft: `${Math.min(node.depth, 10) * 16}px` }" class="policy-share-node rounded-sm border border-l-2 p-2" :class="node.nodeKind === 'GROUP' ? 'border-slate-300 bg-slate-50' : 'border-slate-200 bg-white'">
                                        <div class="flex items-center justify-between gap-2">
                                            <label :for="`policy-share-${node.id}`" class="min-w-0 break-words text-sm"><span v-if="node.depth" aria-hidden="true" class="mr-1 text-slate-400">↳</span><strong>{{ node.name }}</strong><span class="ml-2 rounded-sm border border-slate-200 bg-white px-1 text-xs text-slate-500">{{ node.nodeKind }}</span></label>
                                            <div class="flex shrink-0 items-center gap-1"><input :id="`policy-share-${node.id}`" v-model="state.shares[node.id]" @blur="touched[node.id] = true" inputmode="decimal" placeholder="0–100" :aria-invalid="!!fieldError(node.id)" :aria-describedby="`policy-share-error-${node.id}`" class="w-20 rounded-sm border border-slate-300 p-1.5 text-right text-sm"><span class="text-sm">%</span></div>
                                        </div>
                                        <p v-if="fieldError(node.id)" :id="`policy-share-error-${node.id}`" class="mt-1 text-xs text-red-700">{{ fieldError(node.id) }}</p>
                                        <p v-if="validation.structuralErrors[node.id]" class="mt-2 text-xs text-amber-800">{{ validation.structuralErrors[node.id] }}</p>
                                        <div v-if="node.nodeKind === 'GROUP' && siblingTotal(node.id)" class="policy-sibling-total mt-2 border-t border-slate-200 pt-2 text-xs" :class="totalTone(siblingTotal(node.id))"><strong>Child {{ node.name }}</strong> · {{ totalLabel(siblingTotal(node.id)) }}</div>
                                    </li>
                                </ul>
                            </div>
                            <p v-if="attempted && validation.errors.totals" role="alert" class="text-sm text-red-700">{{ validation.errors.totals }}</p>
                            <section class="space-y-2 border-t border-slate-200 pt-3" aria-labelledby="policy-preview-title"><h3 id="policy-preview-title" class="text-sm font-semibold">Preview</h3><label for="policy-example-amount" class="block text-sm">Contoh amount (Rupiah)</label><div class="flex gap-2"><input id="policy-example-amount" v-model="state.amount" inputmode="numeric" :aria-invalid="!!exampleAmountError" @blur="touched.amount = true" aria-describedby="policy-example-amount-error" class="min-w-0 flex-1 rounded-sm border border-slate-300 p-2 text-sm"><button type="button" class="rounded-sm border border-slate-300 px-3 py-2 text-sm" @click="previewDraft">Lihat preview</button></div><p v-if="exampleAmountError" id="policy-example-amount-error" class="text-sm text-red-700">{{ exampleAmountError }}</p><p class="text-xs text-slate-500">Preview hanya simulasi; tidak membuat atau mengaktifkan version.</p>
                                <p v-if="state.preview && previewStale" class="text-sm text-amber-800">Draft atau amount berubah. Jalankan preview lagi.</p>
                                <div v-if="state.preview && !previewStale" class="rounded-sm border border-slate-200 p-3 text-sm"><strong>{{ state.preview.policy.name }}</strong><ul class="mt-2 space-y-1"><li v-for="node in state.preview.policy.rows" :key="node.allocationId" :style="{ paddingLeft: `${Math.min(node.depth,10)*12}px` }"><span>{{ node.name }} · {{ node.nodeKind }} · {{ formatBasisPoints(node.basisPoints) }}</span><strong v-if="node.nodeKind === 'LEAF'" class="ml-2">{{ rupiah(leafAmount(node.allocationId)) }}</strong></li></ul><p class="mt-2 border-t border-slate-200 pt-2 font-semibold">Total: {{ rupiah(state.preview.totalAllocated) }}</p></div>
                            </section>
                        </fieldset>
                        <p class="text-xs text-slate-500">Buat version tidak mengaktifkan policy. Aktifkan secara terpisah setelah meninjau snapshot.</p>
                        <div class="policy-create-actions flex justify-end gap-2 border-t border-slate-200 pt-3"><button type="button" :disabled="locked" class="rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.cancel">Batal</button><button type="submit" :disabled="locked || loading" class="rounded-sm bg-slate-800 px-4 py-2 text-sm text-white disabled:opacity-50">Buat version</button></div>
                    </form>
                    <form v-if="state.mode === 'activate' && state.context && state.target && state.active && !recovery" class="space-y-4" @submit.prevent="confirmActivation">
                        <section aria-label="Transisi policy aktif" class="rounded-sm border border-slate-200 bg-slate-50 p-3 text-sm">
                            <div class="grid gap-3 sm:grid-cols-2">
                                <div><p class="text-xs font-medium text-slate-500">Policy aktif saat intent dibaca</p><strong v-if="state.active.policy">v{{ state.active.policy.version }} · {{ state.active.policy.name }}</strong><p v-else>Belum ada policy aktif</p><span class="mt-1 inline-block rounded-sm border px-1.5 py-0.5 text-xs" :class="state.active.policyState.state === 'STALE' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-300 bg-white text-slate-700'">{{ state.active.policyState.state === 'CURRENT' ? 'ACTIVE (CURRENT)' : state.active.policyState.state }}</span></div>
                                <div><p class="text-xs font-medium text-slate-500">Target aktivasi →</p><strong>v{{ state.target.version }} · {{ state.target.name }}</strong></div>
                            </div>
                            <p class="mt-2 border-t border-slate-200 pt-2 text-xs text-slate-600">Jika berhasil, target menjadi policy aktif untuk Cash In berikutnya. Transaksi dan snapshot historis tidak berubah.</p>
                        </section><p class="text-sm text-slate-600">Active version saat intent dibaca: {{ state.context.activeVersion ?? 'NONE' }} · Hierarchy revision {{ state.context.hierarchyRevision }} · Activation revision {{ state.context.activationRevision }}</p>
                        <AllocationPolicySnapshot :policy="state.target" />
                        <label class="flex items-start gap-2 text-sm"><input v-model="activationConfirmed" type="checkbox" :disabled="locked || loading" class="mt-1"><span>Saya telah meninjau snapshot dan mengonfirmasi aktivasi version {{ state.target.version }}.</span></label>
                        <div class="policy-activation-actions flex justify-end gap-2 border-t border-slate-200 pt-3"><button type="button" :disabled="locked" class="rounded-sm border border-slate-300 px-3 py-2 text-sm disabled:opacity-50" @click="editor.cancel">Batal</button><button type="submit" :disabled="!activationConfirmed || locked || loading" class="rounded-sm bg-slate-800 px-4 py-2 text-sm text-white disabled:opacity-50">Konfirmasi aktivasi</button></div>
                    </form>
                </div>
            </DialogPanel></div>
        </Dialog>
    </section>
</template>
<script setup>
import { computed, reactive, ref, watch, onMounted, onUnmounted } from 'vue';
import { Dialog, DialogPanel, DialogTitle, DialogDescription } from '@headlessui/vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth.js';
import AppSelect from '../ui/AppSelect.vue';
import AllocationPolicySnapshot from './AllocationPolicySnapshot.vue';
import { policyAdminAllowed, policyAdminClient, validatePolicyEditor, parseExampleRupiah } from '../../services/allocation-policy-admin.js';
import { initialPolicyEditor, createPolicyEditor } from '../../services/allocation-policy-editor.js';
import { formatBasisPoints } from '../../utils/allocation-settings-format.js';
const props=defineProps({hierarchy:{type:Object,default:null},versions:{type:Array,default:null},loading:Boolean,refresh:{type:Function,required:true}});
const auth=useAuthStore(),router=useRouter(),state=reactive(initialPolicyEditor()),selectedVersion=ref(''),activationConfirmed=ref(false);
// AppSelect uses string values; retain the original numeric version model for activation.
const selectedVersionModel=computed({get:()=>String(selectedVersion.value),set:value=>{selectedVersion.value=value===''?'':Number(value);}});
const versionOptions=computed(()=>(props.versions??[]).map(policy=>({value:String(policy.version),label:`v${policy.version} · ${policy.name}`})));
const selectedVersionAvailable=computed(()=>versionOptions.value.some(option=>option.value===selectedVersionModel.value));
const touched=reactive({}),attempted=ref(false),previewAttempted=ref(false);
const admin=computed(()=>policyAdminAllowed(auth));
const locked=computed(()=>state.busy||['conflict','uncertain','confirmed','blocked','forbidden','submitting','load-error'].includes(state.phase));
const recovery=computed(()=>['uncertain','confirmed','blocked','submitting'].includes(state.phase));
const drawerOpen=computed(()=>!!state.mode||state.phase==='blocked');
const validation=computed(()=>validatePolicyEditor(state.name,state.shares,props.hierarchy));
const exampleAmountError=computed(()=>{if(!previewAttempted.value&&!touched.amount)return '';try{parseExampleRupiah(state.amount);return '';}catch{return 'Gunakan bilangan bulat Rupiah ≥ 0 dalam batas safe integer.';}});
const previewStale=computed(()=>{try{return state.preview?.hierarchyRevision!==props.hierarchy?.hierarchyRevision||JSON.stringify({input:validation.value.input,amount:parseExampleRupiah(state.amount)})!==state.previewInput;}catch{return true;}});
const editor=createPolicyEditor({state,auth,router,hierarchy:()=>props.hierarchy,refresh:props.refresh,api:policyAdminClient,storage:{getItem:k=>sessionStorage.getItem(k),setItem:(k,v)=>sessionStorage.setItem(k,v),removeItem:k=>sessionStorage.removeItem(k)}});
function fieldError(key){return (attempted.value || touched[key]) ? validation.value.errors[key] : '';}
function siblingTotal(parentId){return validation.value.totals.find(group=>group.parentId===parentId);}
function totalTone(group){return group.valid ? 'text-green-800' : group.complete && (attempted.value || group.ids.some(id=>touched[id])) ? 'text-red-700' : 'text-slate-500';}
function totalLabel(group){
    if(group.missing && group.invalid)return `${group.missing} share belum diisi · ${group.invalid} persentase tidak valid`;
    if(group.missing)return `${group.missing} share belum diisi`;
    if(group.invalid)return `${group.invalid} persentase tidak valid`;
    return `${totalPercent(group.total)}% / 100% ${group.valid ? '✓' : '— belum valid'}`;
}
function submitCreate(){attempted.value=true;return editor.submit();}
function previewDraft(){attempted.value=true;previewAttempted.value=true;return editor.preview();}
function requestClose(){if(!locked.value)editor.cancel();}
function beginActivation(){if(!selectedVersionAvailable.value)return;activationConfirmed.value=false;return editor.startActivation(Number(selectedVersion.value));}
function confirmActivation(){if(activationConfirmed.value)return editor.submit(true);}
function rupiah(value){return new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(value);}
function leafAmount(id){return state.preview.distribution.find(row=>row.allocationId===id)?.amount;}
function totalPercent(value){return `${Math.floor(value/100)}.${String(value%100).padStart(2,'0')}`;}
watch(()=>state.context,()=>{activationConfirmed.value=false;});
watch(()=>state.mode,()=>{attempted.value=false;previewAttempted.value=false;for(const key of Object.keys(touched))delete touched[key];});
onMounted(editor.restore);
onUnmounted(editor.dispose);
</script>

<style scoped>
.policy-admin-drawer, .policy-admin-drawer > header, .policy-create-actions, .policy-activation-actions { border-radius: 0px; }
@media (min-width: 1024px) {
    .policy-version-select { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: none; }
    .policy-version-select :deep(.app-select-trigger) { height: var(--control-height); border-radius: 5px; font-size: var(--body-size); }
    .policy-version-select :deep(.app-select-trigger:focus) { border: 2px solid var(--color-primary); padding-inline: 11px; outline: none; box-shadow: none; }
    .policy-version-select :deep(.app-select-menu) { z-index: 40; max-width: 100%; }
    .policy-version-select :deep(li > span:first-child) { white-space: normal; overflow-wrap: anywhere; }
}
@media (min-width: 1024px) {
    .policy-create-drawer { max-width: 640px; box-shadow: -4px 0 16px #0f172a14; }
    .policy-create-drawer:focus { outline: none; }
    .policy-create-drawer:focus-visible > header { border-bottom: 2px solid var(--color-primary); padding-bottom: 15px; }
    .policy-create-drawer > header { flex-shrink: 0; padding: var(--space-4) var(--space-5); }
    .policy-create-drawer > header h2 { font-size: 18px; }
    .policy-create-drawer > header p { font-size: var(--secondary-size); line-height: 1.5; }
    .policy-create-drawer .policy-drawer-body { padding: var(--space-4) var(--space-5) 0; overscroll-behavior: contain; }
    .policy-create-form { display: flex; flex-direction: column; min-height: 100%; gap: var(--space-3); }
    .policy-create-form > * { margin-block: 0; }
    .policy-create-form fieldset { min-width: 0; }
    .policy-create-form fieldset > * + * { margin-top: var(--space-3); }
    .policy-create-drawer label { font-size: var(--label-size); color: var(--color-text-secondary); }
    .policy-create-drawer input { height: var(--control-height); border: 1px solid var(--color-control-border); border-radius: 5px; padding: 8px 12px; font-size: var(--body-size); box-shadow: none; }
    .policy-create-drawer input::placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); }
    .policy-create-drawer input:focus { border: 2px solid var(--color-primary); padding: 7px 11px; outline: none; box-shadow: none; }
    .policy-create-drawer input[aria-invalid="true"] { border-color: var(--color-danger); }
    .policy-create-drawer button { min-height: var(--control-height); border-radius: 5px; font-size: var(--secondary-size); }
    .policy-create-drawer button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .policy-create-drawer button:disabled { cursor: not-allowed; }
    .policy-root-total { border: 0; border-radius: 4px; padding: 6px 8px; }
    .policy-share-tree { border-top: 1px solid var(--color-border); }
    .policy-share-tree .policy-share-node { position: relative; margin-top: 0; border: 0; border-bottom: 1px solid var(--color-border); border-radius: 0; padding: 8px 0 8px 12px; background: transparent; }
    .policy-share-node:not([data-depth="0"])::before { content: ''; position: absolute; top: 0; left: 0; width: 7px; height: 28px; border-left: 1px solid var(--color-border); border-bottom: 1px solid var(--color-border); }
    .policy-share-node > div:first-child { align-items: center; gap: var(--space-3); }
    .policy-share-node label { display: flex; flex-wrap: wrap; gap: 2px 6px; min-width: 0; overflow-wrap: anywhere; }
    .policy-share-node label > strong { font-weight: 400; font-size: var(--body-size); }
    .policy-share-node[data-kind="GROUP"] label > strong { font-weight: 600; }
    .policy-share-node label > span:last-child { margin-left: 0; padding: 1px 4px; border: 0; border-radius: 4px; background: var(--color-surface-muted); font-size: 10px; }
    .policy-share-node label > span[aria-hidden] { display: none; }
    .policy-share-node input { width: 80px; text-align: right; font-variant-numeric: tabular-nums; }
    .policy-sibling-total { border: 0; margin-top: var(--space-1); padding-top: 0; line-height: 1.5; }
    .policy-sibling-total > strong { font-weight: 500; }
    .policy-create-actions { position: sticky; bottom: 0; margin-top: auto; padding: var(--space-3) 0; background: var(--color-surface); z-index: 1; flex-shrink: 0; }
}
</style>
