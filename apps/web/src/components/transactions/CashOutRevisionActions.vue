<template>
    <section v-if="isAdmin && (sourceEligible || pending || recovery?.state.blocked || receipt?.originalTransactionId === currentId && receipt || noticeMessage || message && !open)" class="co-revision-actions" aria-label="Cash Out revision actions">
        <div v-if="actionable" class="co-revision-buttons">
            <button type="button" @click="begin('CORRECT_CASH_OUT')">Correct Transaction</button>
            <button type="button" @click="begin('REVERSE_CASH_OUT')">Reverse Transaction</button>
        </div>
        <p v-else-if="sourceEligible && !available && !pending" class="co-revision-muted">Revisi transaksi belum tersedia pada layanan ini.</p>
        <div v-if="recovery?.state.blocked" role="alert" class="co-revision-warning">{{ recovery.state.message }}</div>
        <div v-if="pending" class="co-revision-warning" role="status" aria-live="polite">
            <h2>Percobaan revisi belum selesai</h2>
            <p>{{ recovery.state.message || 'Posting sedang diproses. Jangan membuat operasi baru.' }}</p>
            <p>{{ pending.operation === 'CORRECT_CASH_OUT' ? 'Atomic correction' : 'Full reversal' }}<template v-if="pending.correctedAmount"> · Pengganti {{ formatRupiah(pending.correctedAmount) }}</template></p>
            <p class="co-revision-wrap">Alasan: {{ pending.reason }}</p>
            <p class="co-revision-wrap">Operation key: <code>{{ pending.idempotencyKey }}</code></p>
            <RouterLink :to="detailLink(pending.sourceId)" class="co-revision-link">Transaksi asal: {{ pending.sourceId }}</RouterLink>
            <button type="button" :disabled="!available || submitting || recovery.state.blocked || pending.sourceId !== transaction?.id" @click="retry">{{ submitting ? 'Memproses…' : 'Retry percobaan yang sama' }}</button>
            <p v-if="!available" class="co-revision-muted">Writer belum tersedia. Muat ulang detail setelah layanan siap; intent dan key tetap tersimpan.</p>
        </div>
        <p v-if="!open && (noticeMessage || message)" role="alert" class="co-revision-error">{{ noticeMessage || message }}</p>
        <section v-if="receipt && receipt.originalTransactionId === currentId" class="co-revision-receipt" aria-live="polite">
            <h2>{{ receipt.replayed ? 'Operasi terkonfirmasi — idempotent replay' : 'Operasi berhasil dikonfirmasi' }}</h2>
            <p>{{ receipt.operation === 'CORRECT_CASH_OUT' ? 'Reversal dan replacement berhasil diposting secara atomik.' : 'Full reversal berhasil diposting.' }} {{ receipt.replayed ? 'Replay ini tidak menambah pergerakan dana.' : '' }}</p>
            <p>Efek neto: <strong>{{ formatRupiah(receipt.netChange) }}</strong> · {{ formatWibDateTime(receipt.postedAt) }}</p>
            <p>Nominal asli: {{ formatRupiah(receipt.originalAmount) }}<template v-if="receipt.correctedAmount !== null"> · Pengganti: {{ formatRupiah(receipt.correctedAmount) }}</template></p>
            <p>Reversal IN: {{ formatRupiah(receipt.originalAmount) }}<template v-if="receipt.correctedAmount !== null"> → Replacement OUT: {{ formatRupiah(receipt.correctedAmount) }}</template></p>
            <p class="co-revision-wrap">Actor: {{ receipt.postedBy }} · Resolution: {{ receipt.resolutionState }} · Transaksi asli tetap POSTED.</p>
            <p class="co-revision-wrap">Alasan: {{ receipt.reason }}</p>
            <p v-if="evidenceLoading" role="status">Memuat bukti ledger terposting…</p>
            <div v-if="evidence" class="co-revision-ledger-proof">
                <p>Saldo Physical setelah operasi: <strong>{{ formatRupiah(evidence.physical.balanceAfter) }}</strong></p>
                <p>Saldo Allocation setelah operasi: <strong>{{ formatRupiah(evidence.allocation.balanceAfter) }}</strong></p>
                <p class="co-revision-wrap">Physical Account: {{ evidence.physical.accountId }} · Allocation LEAF: {{ evidence.allocation.allocationId }}</p>
                <p class="co-revision-muted">Saldo dari ledger transaksi terposting, bukan saldo terkini setelah transaksi lain.</p>
            </div>
            <div v-if="evidenceError" role="status"><p>{{ evidenceError }}</p><button type="button" :disabled="evidenceLoading" @click="loadEvidence(receipt)">Muat ulang bukti ledger</button></div>
            <p v-for="link in receiptLinks" :key="link.id" class="co-revision-wrap">{{ link.label }}: <RouterLink class="co-revision-link" :to="detailLink(link.id)">{{ link.id }}</RouterLink></p>
        </section>
    </section>
    <Dialog :open="open && isAdmin" class="relative z-50" @close="close">
        <div class="fixed inset-0 bg-slate-950/50" aria-hidden="true"></div>
        <div class="co-revision-dialog-shell fixed inset-0 overflow-y-auto">
            <div class="flex min-h-full items-center justify-center p-4">
                <DialogPanel class="co-revision-dialog">
                    <header>
                        <div><DialogTitle>{{ operation === 'CORRECT_CASH_OUT' ? 'Correct Cash Out' : 'Reverse Cash Out' }}</DialogTitle>
                        <DialogDescription>{{ operation === 'CORRECT_CASH_OUT' ? 'Amount-only correction: satu operasi atomik reversal dan replacement.' : 'Kompensasi penuh melalui transaksi baru; transaksi asli tidak dihapus.' }}</DialogDescription></div>
                        <button type="button" aria-label="Tutup revisi Cash Out" :disabled="submitting" @click="close">×</button>
                    </header>
                    <div class="co-revision-dialog-body">
                        <dl v-if="source" class="co-revision-source">
                            <div><dt>Transaksi asli</dt><dd class="co-revision-wrap">{{ source.transactionNo }}<br><code>{{ source.id }}</code></dd></div>
                            <div><dt>Nominal asli</dt><dd class="co-revision-emphasis">{{ formatRupiah(source.amount) }}</dd></div>
                            <div><dt>Physical Account</dt><dd class="co-revision-wrap">{{ accountLabel || source.accountId }}</dd></div>
                            <div><dt>Allocation LEAF</dt><dd class="co-revision-wrap">{{ preview?.allocation.name || source.allocationId }}<template v-if="allocationPath"><br>{{ allocationPath }}</template></dd></div>
                            <div><dt>Deskripsi asli</dt><dd class="co-revision-wrap">{{ source.description || '—' }}</dd></div>
                            <div><dt>Tanggal bisnis asli</dt><dd>{{ formatWibDateTime(source.transactionAt) }}</dd></div>
                        </dl>
                        <p class="co-revision-muted">Physical Account, Allocation LEAF, deskripsi dan tanggal bisnis asli tidak dapat diubah. Saldo akhir harus tetap non-negatif.</p>
                        <p class="co-revision-muted">Transaksi asli tetap POSTED. Kompensasi mengembalikan debit tercatat ke kedua pemilik asli; ini pencatatan ledger, bukan refund bank atau pengiriman uang.</p>
                        <form class="co-revision-form" novalidate @submit.prevent="review">
                            <div v-if="operation === 'CORRECT_CASH_OUT'">
                                <label for="co-revision-amount">Nominal pengganti (IDR) *</label>
                                <AppRupiahInput id="co-revision-amount" v-model="amount" :disabled="locked" :aria-invalid="!!errors.amount" aria-describedby="co-revision-amount-help co-revision-amount-error" placeholder="Contoh 90.000" />
                                <p id="co-revision-amount-help" class="co-revision-muted">Rupiah bulat positif, berbeda dari nominal asli. Tanpa desimal.</p>
                                <p v-if="errors.amount" id="co-revision-amount-error" role="alert" class="co-revision-error">{{ errors.amount }}</p>
                            </div>
                            <div><label for="co-revision-reason">Alasan {{ operation === 'CORRECT_CASH_OUT' ? 'koreksi' : 'reversal' }} *</label>
                                <textarea id="co-revision-reason" v-model="reason" rows="2" maxlength="500" :disabled="locked" :aria-invalid="!!errors.reason" aria-describedby="co-revision-reason-error" placeholder="Jelaskan alasan revisi transaksi"></textarea>
                                <p v-if="errors.reason" id="co-revision-reason-error" role="alert" class="co-revision-error">{{ errors.reason }}</p>
                            </div>
                            <button type="submit" :disabled="locked || previewLoading">{{ previewLoading ? 'Memuat preview…' : 'Tinjau dampak' }}</button>
                        </form>
                        <p v-if="submitting" role="status">Posting sedang diproses. Jangan tutup halaman atau membuat operasi baru.</p>
                        <p v-if="message" role="alert" class="co-revision-error">{{ message }}</p>
                        <section v-if="preview" class="co-revision-review" aria-label="Review revisi Cash Out">
                            <h3>{{ operation === 'CORRECT_CASH_OUT' ? 'Review atomic correction' : 'Review full reversal' }}</h3>
                            <dl class="co-revision-source">
                                <div><dt>Reversal bruto</dt><dd>{{ formatRupiah(preview.originalAmount) }}</dd></div>
                                <div v-if="preview.correctedAmount !== null"><dt>Replacement bruto</dt><dd>{{ formatRupiah(preview.correctedAmount) }}</dd></div>
                                <div><dt>Penyesuaian neto</dt><dd class="co-revision-emphasis">{{ formatRupiah(preview.netChange) }}</dd></div>
                                <div><dt>Snapshot preview</dt><dd>{{ formatWibDateTime(preview.snapshotAt) }}</dd></div>
                            </dl>
                            <p class="co-revision-wrap">Alasan konfirmasi: {{ preview.reason }}</p>
                            <ol class="co-revision-order"><li>1. Reversal IN — {{ formatRupiah(preview.originalAmount) }}</li><li v-if="preview.correctedAmount !== null">2. Replacement OUT — {{ formatRupiah(preview.correctedAmount) }}</li></ol>
                            <p class="co-revision-muted">Preview ini tidak mereservasi dana dan tidak menjamin posting berhasil. Server memvalidasi ulang saat konfirmasi.</p>
                            <div class="co-revision-impact-scroll" tabindex="0" role="region" aria-label="Dampak saldo preview">
                                <table><caption>Dampak Physical Account dan Allocation LEAF (estimasi)</caption><thead><tr><th>Pemilik</th><th>Saldo saat preview</th><th>Kredit reversal IN</th><th>Saldo antara</th><th v-if="preview.correctedAmount !== null">Debit replacement OUT</th><th>Estimasi saldo akhir</th><th>Efek neto saldo</th></tr></thead>
                                    <tbody><tr v-for="row in impactRows" :key="row.id"><th scope="row" class="co-revision-wrap">{{ row.label }}<br><code>{{ row.id }}</code></th><td>{{ formatRupiah(row.balanceBefore) }}</td><td>{{ formatRupiah(row.reversalCredit) }}</td><td>{{ formatRupiah(row.intermediateBalance) }}</td><td v-if="preview.correctedAmount !== null">{{ formatRupiah(row.replacementDebit) }}</td><td>{{ formatRupiah(row.balanceAfter) }}</td><td>{{ formatRupiah(row.netChange) }}</td></tr></tbody>
                                </table>
                            </div>
                        </section>
                    </div>
                    <footer>
                        <button type="button" :disabled="submitting" @click="close">{{ pending ? 'Tutup — intent tetap tersimpan' : 'Batal' }}</button>
                        <button v-if="preview && !pending" type="button" class="co-revision-primary" :disabled="locked || previewLoading || !actionable" @click="confirm">{{ submitting ? 'Memproses…' : operation === 'CORRECT_CASH_OUT' ? 'Konfirmasi correction' : 'Konfirmasi full reversal' }}</button>
                    </footer>
                </DialogPanel>
            </div>
        </div>
    </Dialog>
</template>

<script setup>
import { computed, ref, reactive, shallowRef, watch, onBeforeUnmount } from 'vue';
import { Dialog, DialogPanel, DialogTitle, DialogDescription } from '@headlessui/vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth.js';
import AppRupiahInput from '../ui/AppRupiahInput.vue';
import { ApiError } from '../../services/api.js';
import { transactionNumberErrorMessage, cashOutRevisionEligible, correctedCashOutRupiah, normalizeCashOutRevisionIntent, previewCashOutRevision, postCashOutRevision, cashOutRevisionError, cashOutRevisionLedgerEvidence } from '../../services/cash-out-revision.js';
import { createCashOutRevisionRecovery } from '../../services/cash-out-revision-recovery.js';
import { formatRupiah } from '../../utils/money.js';
import { formatWibDateTime } from '../../utils/transaction-history.js';

const props = defineProps({ transaction: {type: Object, default: null}, available: Boolean, accountLabel: {type: String, default: ''}, allocationPath: {type: String, default: ''} });
const emit = defineEmits(['committed', 'unavailable', 'refresh']);
const auth = useAuthStore(), route = useRoute(), router = useRouter();
const isAdmin = computed(() => auth.isAuthenticated && auth.user?.role === 'ADMIN' && auth.user.status === 'ACTIVE');
const sourceEligible = computed(() => cashOutRevisionEligible(auth.user, props.transaction, true));
const recovery = shallowRef(null), open = ref(false), operation = ref(''), source = ref(null);
const amount = ref(''), reason = ref(''), errors = reactive({amount: '', reason: ''});
const preview = ref(null), previewLoading = ref(false), message = ref('');
let generation = 0, alive = true, reviewedIntent = null;
const currentId = computed(() => route.params?.id ?? props.transaction?.id);
const notice = ref(null);
const noticeMessage = computed(() => notice.value?.sourceId === currentId.value ? notice.value.message : '');
const evidence = ref(null), evidenceLoading = ref(false), evidenceError = ref('');
let evidenceGeneration = 0;
const pending = computed(() => recovery.value?.state.pending);
const receipt = computed(() => recovery.value?.state.receipt);
const submitting = computed(() => recovery.value?.state.submitting === true);
const locked = computed(() => submitting.value || !!pending.value || recovery.value?.state.blocked === true);
const actionable = computed(() => isAdmin.value && cashOutRevisionEligible(auth.user, props.transaction, props.available) &&
    !locked.value && receipt.value?.originalTransactionId !== props.transaction?.id);
const detailLink = id => ({name: 'financial-transaction-detail', params: {id}});
const receiptLinks = computed(() => receipt.value ? [
    {label: 'Original', id: receipt.value.originalTransactionId}, {label: 'Reversal', id: receipt.value.reversalTransactionId},
    ...(receipt.value.replacementTransactionId ? [{label: 'Replacement', id: receipt.value.replacementTransactionId}] : [])
] : []);
const impactRows = computed(() => preview.value ? [
    {id: preview.value.accountImpact.accountId, label: 'Physical Account — '+preview.value.account.name, ...preview.value.accountImpact},
    ...preview.value.allocationImpacts.map(row => ({id: row.allocationId, label: 'Allocation LEAF — '+preview.value.allocation.name, ...row}))
] : []);
function invalidate() { generation++; preview.value = null; reviewedIntent = null; previewLoading.value = false; message.value = ''; }
watch([amount, () => reason.value.trim(), operation], invalidate, {flush: 'sync'});
watch(() => props.available, () => { invalidate(); if (props.available !== true) open.value = false; }, {flush:'sync'});
watch(() => [props.transaction?.status,props.transaction?.resolutionState,props.transaction?.amount,props.transaction?.accountId,props.transaction?.allocationId,props.transaction?.compensationTransactionId], () => { invalidate(); if(!sourceEligible.value) open.value=false; }, {flush:'sync'});
watch(currentId, () => { invalidate(); open.value=false; notice.value=null; evidenceGeneration++; evidence.value=null; evidenceError.value=''; evidenceLoading.value=false; }, {flush:'sync'});
watch(() => props.transaction?.id, () => { invalidate(); open.value = false; });
watch(() => [auth.sessionEpoch, auth.user?.id, auth.user?.role, auth.user?.status, auth.isAuthenticated], () => {
    invalidate(); notice.value=null; open.value = false; evidenceGeneration++; evidence.value=null; evidenceError.value=''; evidenceLoading.value=false; recovery.value = null;
    if (!isAdmin.value) return;
    const epoch = auth.sessionEpoch, userId = auth.user.id;
    const current = () => alive && isAdmin.value && auth.sessionEpoch === epoch && auth.user?.id === userId;
    recovery.value = createCashOutRevisionRecovery({userId, isCurrent: current, makeReactive: reactive, post: postCashOutRevision,
        storage: {getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value), removeItem: key => window.sessionStorage.removeItem(key)}});
    recovery.value.restore();
}, {immediate: true, flush: 'sync'});
onBeforeUnmount(() => { alive = false; evidenceGeneration++; invalidate(); });
function begin(kind) {
    if (!actionable.value) return;
    notice.value = null;
    source.value = {...props.transaction}; operation.value = kind; amount.value = ''; reason.value = '';
    errors.amount = ''; errors.reason = ''; invalidate(); open.value = true;
}
function close() { if (submitting.value) return; open.value = false; invalidate(); }
async function unauthorized(error) {
    if (error instanceof ApiError && error.status === 401) {
        auth.invalidateSession();
        await router.replace({name: 'login', query: {redirect: route.fullPath}});
    }
}
async function review() {
    if (!actionable.value || locked.value || previewLoading.value) return;
    invalidate(); errors.amount = ''; errors.reason = '';
    const corrected = correctedCashOutRupiah(amount.value);
    if (operation.value === 'CORRECT_CASH_OUT' && (corrected === null || corrected === source.value.amount)) errors.amount = 'Gunakan nominal Rupiah bulat positif yang aman dan berbeda dari nominal asli.';
    if (!reason.value.trim() || reason.value.trim().length > 500) errors.reason = 'Alasan wajib diisi dengan 1–500 karakter.';
    if (errors.amount || errors.reason) return;
    const intent = normalizeCashOutRevisionIntent({sourceId: source.value.id, operation: operation.value, reason: reason.value,
        ...(operation.value === 'CORRECT_CASH_OUT' ? {correctedAmount: corrected} : {})});
    const token = ++generation, epoch = auth.sessionEpoch;
    previewLoading.value = true;
    try {
        const value = await previewCashOutRevision(intent);
        if (!alive || token !== generation || epoch !== auth.sessionEpoch || !isAdmin.value || props.available !== true || source.value?.id !== currentId.value) return;
        if (value.originalAmount !== source.value.amount || value.accountImpact.accountId !== source.value.accountId || value.allocationImpacts[0].allocationId !== source.value.allocationId) throw new ApiError(502, 'INVALID_RESPONSE', 'Preview identity mismatch');
        reviewedIntent = intent; preview.value = value;
    } catch (error) {
        if (!alive || token !== generation || epoch !== auth.sessionEpoch) return;
        message.value = cashOutRevisionError(error);
        notice.value = {sourceId: currentId.value, message: message.value};
        if (error instanceof ApiError && [404, 503].includes(error.status) && !transactionNumberErrorMessage(error)) emit('unavailable');
        await unauthorized(error);
    } finally { if (token === generation) previewLoading.value = false; }
}
async function deliver() {
    const controller = recovery.value, epoch = auth.sessionEpoch;
    const sourceId = controller.state.pending?.sourceId;
    const result = await controller.send();
    if (!alive || epoch !== auth.sessionEpoch || controller !== recovery.value || !isAdmin.value || currentId.value !== sourceId) return;
    if (result?.receipt) { open.value = false; notice.value=null; invalidate(); void loadEvidence(result.receipt); emit('committed', result.receipt); }
    else if (result?.error) {
        message.value = controller.state.message;
        notice.value = {sourceId: currentId.value, message: message.value};
        preview.value = null;
        reviewedIntent = null;
        if (controller.state.pending) open.value = false;
        if (result.error.status === 404 || result.error.status === 503 && result.error.code !== 'COMMIT_OUTCOME_UNKNOWN' && !transactionNumberErrorMessage(result.error)) emit('unavailable');
        if (result.rejected && result.error.status === 409) { open.value=false; emit('refresh'); }
        await unauthorized(result.error);
    }
}
async function confirm() {
    if (!actionable.value || !preview.value || !reviewedIntent || previewLoading.value) return;
    try {
        const intent = normalizeCashOutRevisionIntent({...reviewedIntent, idempotencyKey: globalThis.crypto.randomUUID()}, true);
        if (recovery.value.prepare(intent)) await deliver();
    } catch { message.value = 'Operation key tidak dapat dibuat. Tidak ada posting; gunakan browser dengan secure context.'; }
}
async function loadEvidence(value) {
    if (!value || !isAdmin.value || value.originalTransactionId !== currentId.value) return;
    const token=++evidenceGeneration,epoch=auth.sessionEpoch,controller=recovery.value;
    evidence.value=null; evidenceError.value=''; evidenceLoading.value=true;
    try {
        const result=await cashOutRevisionLedgerEvidence(value);
        if(alive&&token===evidenceGeneration&&epoch===auth.sessionEpoch&&controller===recovery.value&&value.originalTransactionId===currentId.value) evidence.value=result;
    } catch {
        if(alive&&token===evidenceGeneration&&epoch===auth.sessionEpoch&&controller===recovery.value) evidenceError.value='Operasi sudah terkonfirmasi. Bukti ledger belum tersedia; muat ulang hanya data ledger, jangan ulangi posting.';
    } finally { if(token===evidenceGeneration) evidenceLoading.value=false; }
}
async function retry() {
    if (!isAdmin.value || !props.available || pending.value?.sourceId !== props.transaction?.id || submitting.value) return;
    await deliver();
}
</script>

<style scoped>
.co-revision-actions, .co-revision-dialog { color: var(--color-text-primary); font-size: 13px; }
.co-revision-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.co-revision-actions button, .co-revision-dialog button { min-height: 40px; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text-primary); font-size: 13px; font-weight: 500; }
.co-revision-actions button:disabled, .co-revision-dialog button:disabled { opacity: .5; cursor: not-allowed; }
.co-revision-actions :is(button,a):focus-visible, .co-revision-dialog :is(button,a,[tabindex]):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.co-revision-dialog { width: min(920px, 100%); max-height: 85vh; display: flex; flex-direction: column; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); box-shadow: 0 8px 24px rgb(15 23 42 / .12); }
.co-revision-dialog header, .co-revision-dialog footer { display: flex; justify-content: space-between; align-items: start; gap: 12px; padding: 16px 20px; flex-shrink: 0; }
.co-revision-dialog header { border-bottom: 1px solid var(--color-border); }
.co-revision-dialog header h2, .co-revision-dialog h3, .co-revision-actions h2 { font-size: 15px; font-weight: 600; }
.co-revision-dialog header p { margin-top: 4px; color: var(--color-text-secondary); }
.co-revision-dialog-body { overflow-y: auto; min-height: 0; padding: 20px; display: grid; gap: 16px; }
.co-revision-dialog footer { align-items: center; border-top: 1px solid var(--color-border); }
.co-revision-dialog .co-revision-primary { background: var(--color-primary); border-color: var(--color-primary); color: white; }
.co-revision-source { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px 20px; }
.co-revision-source dt, .co-revision-muted { color: var(--color-text-muted); font-size: 12px; }
.co-revision-source dd { margin-top: 4px; }
.co-revision-emphasis { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.co-revision-form { display: grid; gap: 12px; }
.co-revision-form label { display: block; font-weight: 500; margin-bottom: 6px; }
.co-revision-form input, .co-revision-form textarea { width: 100%; min-height: 40px; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text-primary); font-size: 13px; outline: none; box-shadow: none; }
.co-revision-form input:focus, .co-revision-form textarea:focus { border: 2px solid var(--color-primary); padding: 7px 11px; box-shadow: none; }
.co-revision-form :is(input,textarea)::placeholder { color: var(--color-text-muted); }
.co-revision-form [aria-invalid="true"] { border-color: #dc2626; }
.co-revision-form textarea { resize: vertical; }
.co-revision-form button { justify-self: start; }
.co-revision-error { color: var(--color-danger, #dc2626); font-size: 13px; }
.co-revision-warning, .co-revision-receipt { margin-top: 12px; padding: 16px; border: 1px solid var(--color-border); border-left: 3px solid var(--color-primary); border-radius: 8px; background: var(--color-surface); display: grid; gap: 8px; }
.co-revision-warning { border-left-color: #d97706; }
.co-revision-review { display: grid; gap: 12px; border-top: 1px solid var(--color-border); padding-top: 16px; }
.co-revision-wrap { overflow-wrap: anywhere; min-width: 0; }
.co-revision-link { color: var(--color-primary); text-decoration: underline; }
.co-revision-impact-scroll { overflow-x: auto; }
.co-revision-impact-scroll table { width: 100%; min-width: 680px; border-collapse: collapse; }
.co-revision-impact-scroll caption { text-align: left; color: var(--color-text-secondary); margin-bottom: 8px; }
.co-revision-impact-scroll th, .co-revision-impact-scroll td { padding: 10px 8px; border-bottom: 1px solid var(--color-border); text-align: right; font-size: 12px; font-variant-numeric: tabular-nums; }
.co-revision-impact-scroll th:first-child { text-align: left; max-width: 220px; }
@media (max-width: 639px) { .co-revision-source { grid-template-columns: minmax(0,1fr); } .co-revision-dialog header, .co-revision-dialog footer, .co-revision-dialog-body { padding: 12px; } .co-revision-dialog footer { flex-wrap: wrap; } }
</style>
