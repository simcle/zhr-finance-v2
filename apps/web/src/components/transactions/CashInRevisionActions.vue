<template>
    <section v-if="isAdmin && (sourceEligible || pending || recovery?.state.blocked || receipt?.originalTransactionId === transaction?.id && receipt)" class="revision-actions" aria-label="Cash In revision actions">
        <div v-if="actionable" class="revision-buttons">
            <button type="button" @click="begin('CORRECT_CASH_IN')">Correct Transaction</button>
            <button type="button" @click="begin('REVERSE_CASH_IN')">Reverse Transaction</button>
        </div>
        <p v-else-if="sourceEligible && !available && !pending" class="revision-muted">Revisi transaksi belum tersedia pada layanan ini.</p>
        <div v-if="recovery?.state.blocked" role="alert" class="revision-warning">{{ recovery.state.message }}</div>
        <div v-if="pending" class="revision-warning" role="status" aria-live="polite">
            <h2>Percobaan revisi belum selesai</h2>
            <p>{{ recovery.state.message || 'Posting sedang diproses. Jangan membuat operasi baru.' }}</p>
            <p>{{ pending.operation === 'CORRECT_CASH_IN' ? 'Atomic correction' : 'Full reversal' }}<template v-if="pending.correctedAmount"> · Pengganti {{ formatRupiah(pending.correctedAmount) }}</template></p>
            <p class="revision-wrap">Alasan: {{ pending.reason }}</p>
            <p class="revision-wrap">Operation key: <code>{{ pending.idempotencyKey }}</code></p>
            <RouterLink :to="detailLink(pending.sourceId)" class="revision-link">Transaksi asal: {{ pending.sourceId }}</RouterLink>
            <button type="button" :disabled="!available || submitting || recovery.state.blocked || pending.sourceId !== transaction?.id" @click="retry">{{ submitting ? 'Memproses…' : 'Retry percobaan yang sama' }}</button>
            <p v-if="!available" class="revision-muted">Writer belum tersedia. Muat ulang detail setelah layanan siap; intent dan key tetap tersimpan.</p>
        </div>
        <section v-if="receipt && receipt.originalTransactionId === transaction?.id" class="revision-receipt" aria-live="polite">
            <h2>{{ receipt.replayed ? 'Operasi terkonfirmasi — idempotent replay' : 'Operasi berhasil dikonfirmasi' }}</h2>
            <p>{{ receipt.operation === 'CORRECT_CASH_IN' ? 'Reversal dan replacement berhasil diposting secara atomik.' : 'Full reversal berhasil diposting.' }} {{ receipt.replayed ? 'Replay ini tidak menambah pergerakan dana.' : '' }}</p>
            <p>Efek neto: <strong>{{ formatRupiah(receipt.netChange) }}</strong> · {{ formatWibDateTime(receipt.postedAt) }}</p>
            <p class="revision-wrap">Alasan: {{ receipt.reason }}</p>
            <p v-for="link in receiptLinks" :key="link.id" class="revision-wrap">{{ link.label }}: <RouterLink class="revision-link" :to="detailLink(link.id)">{{ link.id }}</RouterLink></p>
        </section>
    </section>
    <Dialog :open="open && isAdmin" class="relative z-50" @close="close">
        <div class="fixed inset-0 bg-slate-950/50" aria-hidden="true"></div>
        <div class="revision-dialog-shell fixed inset-0 overflow-y-auto">
            <div class="flex min-h-full items-center justify-center p-4">
                <DialogPanel class="revision-dialog">
                    <header>
                        <div><DialogTitle>{{ operation === 'CORRECT_CASH_IN' ? 'Correct Cash In' : 'Reverse Cash In' }}</DialogTitle>
                        <DialogDescription>{{ operation === 'CORRECT_CASH_IN' ? 'Amount-only correction: satu operasi atomik reversal dan replacement.' : 'Kompensasi penuh melalui transaksi baru; transaksi asli tidak dihapus.' }}</DialogDescription></div>
                        <button type="button" aria-label="Tutup revisi Cash In" :disabled="submitting" @click="close">×</button>
                    </header>
                    <div class="revision-dialog-body">
                        <dl v-if="source" class="revision-source">
                            <div><dt>Transaksi asli</dt><dd class="revision-wrap">{{ source.transactionNo }}<br><code>{{ source.id }}</code></dd></div>
                            <div><dt>Nominal asli</dt><dd class="revision-emphasis">{{ formatRupiah(source.amount) }}</dd></div>
                            <div><dt>Physical Account</dt><dd class="revision-wrap">{{ accountLabel || source.accountId }}</dd></div>
                            <div><dt>Policy historis</dt><dd class="revision-wrap">{{ source.historicalPolicy?.name || source.policyId }} · v{{ source.policyVersion }}</dd></div>
                        </dl>
                        <p class="revision-muted">Account, tanggal bisnis, policy dan distribusi asli tidak dapat diubah. Saldo akhir harus tetap non-negatif.</p>
                        <form class="revision-form" novalidate @submit.prevent="review">
                            <div v-if="operation === 'CORRECT_CASH_IN'">
                                <label for="revision-amount">Nominal pengganti (IDR) *</label>
                                <AppRupiahInput id="revision-amount" v-model="amount" :disabled="locked" :aria-invalid="!!errors.amount" aria-describedby="revision-amount-help revision-amount-error" placeholder="Contoh 90.000" />
                                <p id="revision-amount-help" class="revision-muted">Rupiah bulat positif, berbeda dari nominal asli. Tanpa desimal.</p>
                                <p v-if="errors.amount" id="revision-amount-error" role="alert" class="revision-error">{{ errors.amount }}</p>
                            </div>
                            <div><label for="revision-reason">Alasan {{ operation === 'CORRECT_CASH_IN' ? 'koreksi' : 'reversal' }} *</label>
                                <textarea id="revision-reason" v-model="reason" rows="2" maxlength="500" :disabled="locked" :aria-invalid="!!errors.reason" aria-describedby="revision-reason-error" placeholder="Jelaskan alasan revisi transaksi"></textarea>
                                <p v-if="errors.reason" id="revision-reason-error" role="alert" class="revision-error">{{ errors.reason }}</p>
                            </div>
                            <button type="submit" :disabled="locked || previewLoading">{{ previewLoading ? 'Memuat preview…' : 'Tinjau dampak' }}</button>
                        </form>
                        <p v-if="submitting" role="status">Posting sedang diproses. Jangan tutup halaman atau membuat operasi baru.</p>
                        <p v-if="message" role="alert" class="revision-error">{{ message }}</p>
                        <section v-if="preview" class="revision-review" aria-label="Review revisi Cash In">
                            <h3>{{ operation === 'CORRECT_CASH_IN' ? 'Review atomic correction' : 'Review full reversal' }}</h3>
                            <dl class="revision-source">
                                <div><dt>Reversal bruto</dt><dd>{{ formatRupiah(preview.originalAmount) }}</dd></div>
                                <div v-if="preview.correctedAmount !== null"><dt>Replacement bruto</dt><dd>{{ formatRupiah(preview.correctedAmount) }}</dd></div>
                                <div><dt>Penyesuaian neto</dt><dd class="revision-emphasis">{{ formatRupiah(preview.netChange) }}</dd></div>
                                <div><dt>Snapshot preview</dt><dd>{{ formatWibDateTime(preview.snapshotAt) }}</dd></div>
                            </dl>
                            <p class="revision-muted revision-wrap">Policy historis {{ preview.policyId }} · v{{ preview.policyVersion }}. Estimasi ini tidak mereservasi dana; server memvalidasi ulang saat konfirmasi.</p>
                            <div class="revision-impact-scroll" tabindex="0" role="region" aria-label="Dampak saldo preview">
                                <table><caption>Dampak Physical Account dan Allocation LEAF (estimasi)</caption><thead><tr><th>Pemilik</th><th>Saldo saat preview</th><th>Kredit pengganti</th><th>Debit reversal</th><th>Estimasi saldo akhir</th></tr></thead>
                                    <tbody><tr v-for="row in impactRows" :key="row.id"><th scope="row" class="revision-wrap">{{ row.label }}<br><code>{{ row.id }}</code></th><td>{{ formatRupiah(row.balanceBefore) }}</td><td>{{ formatRupiah(row.replacementCredit) }}</td><td>{{ formatRupiah(row.reversalDebit) }}</td><td>{{ formatRupiah(row.balanceAfter) }}</td></tr></tbody>
                                </table>
                            </div>
                        </section>
                    </div>
                    <footer>
                        <button type="button" :disabled="submitting" @click="close">{{ pending ? 'Tutup — intent tetap tersimpan' : 'Batal' }}</button>
                        <button v-if="preview && !pending" type="button" class="revision-primary" :disabled="locked || previewLoading || !actionable" @click="confirm">{{ submitting ? 'Memproses…' : operation === 'CORRECT_CASH_IN' ? 'Konfirmasi correction' : 'Konfirmasi full reversal' }}</button>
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
import { transactionNumberErrorMessage, revisionEligible, correctedRupiah, normalizeRevisionIntent, previewCashInRevision, postCashInRevision, revisionError } from '../../services/cash-in-revision.js';
import { createRevisionRecovery } from '../../services/cash-in-revision-recovery.js';
import { formatRupiah } from '../../utils/money.js';
import { formatWibDateTime } from '../../utils/transaction-history.js';

const props = defineProps({ transaction: {type: Object, default: null}, available: Boolean, accountLabel: {type: String, default: ''} });
const emit = defineEmits(['committed', 'unavailable']);
const auth = useAuthStore(), route = useRoute(), router = useRouter();
const isAdmin = computed(() => auth.isAuthenticated && auth.user?.role === 'ADMIN' && auth.user.status === 'ACTIVE');
const sourceEligible = computed(() => revisionEligible(auth.user, props.transaction, true));
const recovery = shallowRef(null), open = ref(false), operation = ref(''), source = ref(null);
const amount = ref(''), reason = ref(''), errors = reactive({amount: '', reason: ''});
const preview = ref(null), previewLoading = ref(false), message = ref('');
let generation = 0, alive = true, reviewedIntent = null;
const pending = computed(() => recovery.value?.state.pending);
const receipt = computed(() => recovery.value?.state.receipt);
const submitting = computed(() => recovery.value?.state.submitting === true);
const locked = computed(() => submitting.value || !!pending.value || recovery.value?.state.blocked === true);
const actionable = computed(() => isAdmin.value && revisionEligible(auth.user, props.transaction, props.available) &&
    !locked.value && receipt.value?.originalTransactionId !== props.transaction?.id);
const detailLink = id => ({name: 'financial-transaction-detail', params: {id}});
const receiptLinks = computed(() => receipt.value ? [
    {label: 'Original', id: receipt.value.originalTransactionId}, {label: 'Reversal', id: receipt.value.reversalTransactionId},
    ...(receipt.value.replacementTransactionId ? [{label: 'Replacement', id: receipt.value.replacementTransactionId}] : [])
] : []);
const impactRows = computed(() => preview.value ? [
    {id: preview.value.accountImpact.accountId, label: 'Physical Account', ...preview.value.accountImpact},
    ...preview.value.allocationImpacts.map(row => ({id: row.allocationId, label: 'Allocation LEAF', ...row}))
] : []);
function invalidate() { generation++; preview.value = null; reviewedIntent = null; previewLoading.value = false; message.value = ''; }
watch([amount, reason], invalidate, {flush: 'sync'});
watch(() => props.transaction?.id, () => { invalidate(); open.value = false; });
watch(() => [auth.sessionEpoch, auth.user?.id, auth.user?.role, auth.user?.status, auth.isAuthenticated], () => {
    invalidate(); open.value = false; recovery.value = null;
    if (!isAdmin.value) return;
    const epoch = auth.sessionEpoch, userId = auth.user.id;
    const current = () => alive && isAdmin.value && auth.sessionEpoch === epoch && auth.user?.id === userId;
    recovery.value = createRevisionRecovery({userId, isCurrent: current, makeReactive: reactive, post: postCashInRevision,
        storage: {getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value), removeItem: key => window.sessionStorage.removeItem(key)}});
    recovery.value.restore();
}, {immediate: true, flush: 'sync'});
onBeforeUnmount(() => { alive = false; invalidate(); });
function begin(kind) {
    if (!actionable.value) return;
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
    const corrected = correctedRupiah(amount.value);
    if (operation.value === 'CORRECT_CASH_IN' && (corrected === null || corrected === source.value.amount)) errors.amount = 'Gunakan nominal Rupiah bulat positif yang aman dan berbeda dari nominal asli.';
    if (!reason.value.trim() || reason.value.trim().length > 500) errors.reason = 'Alasan wajib diisi dengan 1–500 karakter.';
    if (errors.amount || errors.reason) return;
    const intent = normalizeRevisionIntent({sourceId: source.value.id, operation: operation.value, reason: reason.value,
        ...(operation.value === 'CORRECT_CASH_IN' ? {correctedAmount: corrected} : {})});
    const token = ++generation, epoch = auth.sessionEpoch;
    previewLoading.value = true;
    try {
        const value = await previewCashInRevision(intent);
        if (!alive || token !== generation || epoch !== auth.sessionEpoch || !isAdmin.value) return;
        if (value.originalAmount !== source.value.amount || value.accountImpact.accountId !== source.value.accountId || value.policyId !== source.value.policyId || value.policyVersion !== source.value.policyVersion) throw new ApiError(502, 'INVALID_RESPONSE', 'Preview identity mismatch');
        reviewedIntent = intent; preview.value = value;
    } catch (error) {
        if (!alive || token !== generation || epoch !== auth.sessionEpoch) return;
        message.value = revisionError(error);
        if (error instanceof ApiError && [404, 503].includes(error.status) && !transactionNumberErrorMessage(error)) emit('unavailable');
        await unauthorized(error);
    } finally { if (token === generation) previewLoading.value = false; }
}
async function deliver() {
    const controller = recovery.value, epoch = auth.sessionEpoch;
    const result = await controller.send();
    if (!alive || epoch !== auth.sessionEpoch || controller !== recovery.value || !isAdmin.value) return;
    if (result?.receipt) { open.value = false; invalidate(); emit('committed', result.receipt); }
    else if (result?.error) {
        message.value = controller.state.message;
        preview.value = null;
        reviewedIntent = null;
        if (controller.state.pending) open.value = false;
        if (result.error.status === 404 || result.error.status === 503 && result.error.code !== 'COMMIT_OUTCOME_UNKNOWN' && !transactionNumberErrorMessage(result.error)) emit('unavailable');
        await unauthorized(result.error);
    }
}
async function confirm() {
    if (!actionable.value || !preview.value || !reviewedIntent || previewLoading.value) return;
    try {
        const intent = normalizeRevisionIntent({...reviewedIntent, idempotencyKey: globalThis.crypto.randomUUID()}, true);
        if (recovery.value.prepare(intent)) await deliver();
    } catch { message.value = 'Operation key tidak dapat dibuat. Tidak ada posting; gunakan browser dengan secure context.'; }
}
async function retry() {
    if (!isAdmin.value || !props.available || pending.value?.sourceId !== props.transaction?.id || submitting.value) return;
    await deliver();
}
</script>

<style scoped>
.revision-actions, .revision-dialog { color: var(--color-text-primary); font-size: 13px; }
.revision-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.revision-actions button, .revision-dialog button { min-height: 40px; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text-primary); font-size: 13px; font-weight: 500; }
.revision-actions button:disabled, .revision-dialog button:disabled { opacity: .5; cursor: not-allowed; }
.revision-actions :is(button,a):focus-visible, .revision-dialog :is(button,a,[tabindex]):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.revision-dialog { width: min(920px, 100%); max-height: 85vh; display: flex; flex-direction: column; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); box-shadow: 0 8px 24px rgb(15 23 42 / .12); }
.revision-dialog header, .revision-dialog footer { display: flex; justify-content: space-between; align-items: start; gap: 12px; padding: 16px 20px; flex-shrink: 0; }
.revision-dialog header { border-bottom: 1px solid var(--color-border); }
.revision-dialog header h2, .revision-dialog h3, .revision-actions h2 { font-size: 15px; font-weight: 600; }
.revision-dialog header p { margin-top: 4px; color: var(--color-text-secondary); }
.revision-dialog-body { overflow-y: auto; min-height: 0; padding: 20px; display: grid; gap: 16px; }
.revision-dialog footer { align-items: center; border-top: 1px solid var(--color-border); }
.revision-dialog .revision-primary { background: var(--color-primary); border-color: var(--color-primary); color: white; }
.revision-source { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px 20px; }
.revision-source dt, .revision-muted { color: var(--color-text-muted); font-size: 12px; }
.revision-source dd { margin-top: 4px; }
.revision-emphasis { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.revision-form { display: grid; gap: 12px; }
.revision-form label { display: block; font-weight: 500; margin-bottom: 6px; }
.revision-form input, .revision-form textarea { width: 100%; min-height: 40px; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text-primary); font-size: 13px; outline: none; box-shadow: none; }
.revision-form input:focus, .revision-form textarea:focus { border: 2px solid var(--color-primary); padding: 7px 11px; box-shadow: none; }
.revision-form :is(input,textarea)::placeholder { color: var(--color-text-muted); }
.revision-form [aria-invalid="true"] { border-color: #dc2626; }
.revision-form textarea { resize: vertical; }
.revision-form button { justify-self: start; }
.revision-error { color: var(--color-danger, #dc2626); font-size: 13px; }
.revision-warning, .revision-receipt { margin-top: 12px; padding: 16px; border: 1px solid var(--color-border); border-left: 3px solid var(--color-primary); border-radius: 8px; background: var(--color-surface); display: grid; gap: 8px; }
.revision-warning { border-left-color: #d97706; }
.revision-review { display: grid; gap: 12px; border-top: 1px solid var(--color-border); padding-top: 16px; }
.revision-wrap { overflow-wrap: anywhere; min-width: 0; }
.revision-link { color: var(--color-primary); text-decoration: underline; }
.revision-impact-scroll { overflow-x: auto; }
.revision-impact-scroll table { width: 100%; min-width: 680px; border-collapse: collapse; }
.revision-impact-scroll caption { text-align: left; color: var(--color-text-secondary); margin-bottom: 8px; }
.revision-impact-scroll th, .revision-impact-scroll td { padding: 10px 8px; border-bottom: 1px solid var(--color-border); text-align: right; font-size: 12px; font-variant-numeric: tabular-nums; }
.revision-impact-scroll th:first-child { text-align: left; max-width: 220px; }
@media (max-width: 639px) { .revision-source { grid-template-columns: minmax(0,1fr); } .revision-dialog header, .revision-dialog footer, .revision-dialog-body { padding: 12px; } .revision-dialog footer { flex-wrap: wrap; } }
</style>
