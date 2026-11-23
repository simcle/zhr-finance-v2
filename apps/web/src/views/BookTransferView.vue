
<template>
    <section class="space-y-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="text-[22px] font-semibold tracking-tight text-slate-900">
                    Book Transfer
                </h1>
                <p class="mt-1 text-sm text-slate-500">
                    Pindahkan dana antar Physical Account. Total dana fisik tetap dan saldo Allocation tidak berubah.
                </p>
            </div>

            <RouterLink
                :to="{ name: 'financial-transactions' }"
                class="rounded-sm border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
                Transaction History
            </RouterLink>
        </div>

        <div
            v-if="!canPost"
            role="alert"
            class="rounded-sm border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800"
        >
            <template v-if="!auth.isAuthenticated">
                {{ errorMessage || 'Sesi berakhir. Masuk kembali untuk melanjutkan.' }}
            </template>
            <template v-else>
                Akun ini tidak memiliki izin untuk melakukan Book Transfer.
                Fitur posting hanya tersedia untuk ADMIN dan FINANCE.
            </template>
        </div>

        <template v-else>
            <div v-if="recovery.state.confirmedId && !blocked" role="status" class="rounded-sm border border-green-200 bg-green-50 p-5 text-sm text-green-900">
                Book Transfer berhasil diposting. ID: {{ recovery.state.confirmedId }}.
                <RouterLink :to="{ name: 'financial-transaction-detail', params: { id: recovery.state.confirmedId } }" class="ml-2 font-medium underline">Lihat transaksi</RouterLink>
            </div>
            <div
                v-if="blocked"
                role="alert"
                class="rounded-sm border border-red-200 bg-red-50 p-5 text-sm text-red-800"
            >
                {{ blockedMessage }}
            </div>

            <div
                v-if="pendingAttempt && !submitting && !blocked"
                role="alert"
                class="rounded-sm border border-amber-300 bg-amber-50 p-5"
            >
                <h2 class="text-sm font-semibold text-amber-900">
                    {{ recovery.state.pendingConflict ? 'Konflik identitas request' : 'Status posting belum dapat dipastikan' }}
                </h2>

                <p class="mt-2 text-sm leading-6 text-amber-800">
                    {{ recovery.state.message || 'Percobaan Book Transfer sebelumnya mungkin sudah tercatat. Jangan membuat transaksi baru untuk pemindahan yang sama. Periksa Transaction History atau retry percobaan asli.' }}
                </p>

                <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-2" aria-label="Pending Book Transfer details">
                    <div>
                        <dt class="text-xs text-amber-800">Physical Account Sumber ID</dt>
                        <dd class="mt-1 break-all font-medium text-amber-950">{{ pendingAttempt.sourceAccountId }}</dd>
                    </div>
                    <div>
                        <dt class="text-xs text-amber-800">Physical Account Tujuan ID</dt>
                        <dd class="mt-1 break-all font-medium text-amber-950">{{ pendingAttempt.destinationAccountId }}</dd>
                    </div>
                    <div>
                        <dt class="text-xs text-amber-800">Amount (IDR)</dt>
                        <dd class="mt-1 font-medium text-amber-950">{{ formatRupiah(pendingAttempt.amount) }}</dd>
                    </div>
                </dl>

                <div class="mt-4 flex flex-wrap gap-3">
                    <button
                        type="button"
                        class="rounded-sm bg-amber-900 px-4 py-2 text-sm font-medium text-white hover:bg-amber-800"
                        @click="retryPending"
                    >
                        Retry Same Attempt
                    </button>

                    <RouterLink
                        :to="{ name: 'financial-transactions' }"
                        class="rounded-sm border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900"
                    >
                        Check Transaction History
                    </RouterLink>
                </div>
            </div>

            <div
                v-if="errorMessage && !blocked && !pendingAttempt"
                role="alert"
                class="rounded-sm border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
                {{ errorMessage }}
            </div>

            <div v-if="!pendingAttempt && !blocked && !recovery.state.confirmedId" class="max-w-[850px] rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-6 py-5">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Book Transfer Information
                    </h2>
                    <p class="mt-1 text-xs text-slate-500">
                        Semua field bertanda * wajib diisi.
                    </p>
                </div>

                <form
                    class="space-y-5 p-6"
                    novalidate
                    @submit.prevent="reviewPosting"
                >
                    <div>
                        <AppSelect v-model="form.sourceAccountId" label="Physical Account Sumber *"
                            :options="accountOptions" :disabled="formLocked || loadingAccounts" />
                        <p v-if="fieldErrors.sourceAccountId" role="alert" class="mt-2 text-xs text-red-600">{{ fieldErrors.sourceAccountId }}</p>
                    </div>

                    <div>
                        <AppSelect
                            v-model="form.destinationAccountId"
                            label="Physical Account Tujuan *"
                            :options="accountOptions"
                            :disabled="formLocked || loadingAccounts"
                        />
                        <p v-if="fieldErrors.destinationAccountId" role="alert" class="mt-2 text-xs text-red-600">
                            {{ fieldErrors.destinationAccountId }}
                        </p>
                        <div class="mt-2 flex items-center justify-between gap-3">
                            <p class="text-xs text-slate-500">
                                {{ loadingAccounts ? 'Memuat katalog rekening ACTIVE...' : accounts.length >= 2 ? `${accounts.length} rekening ACTIVE tersedia` : accounts.length === 1 ? 'Diperlukan dua rekening ACTIVE berbeda untuk pemindahan.' : 'Tidak ada rekening ACTIVE tersedia.' }}
                            </p>
                            <button type="button" :disabled="formLocked || loadingAccounts" class="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50" @click="loadAccounts">
                                Refresh Accounts
                            </button>
                        </div>
                        <p v-if="catalogRequiresRefresh" class="mt-2 text-xs text-amber-800">Konflik posting. Refresh Accounts secara eksplisit sebelum review ulang.</p>
                        <p v-if="accountError" role="alert" class="mt-2 text-xs text-red-600">{{ accountError }}</p>
                    </div>

                    <div class="rounded-sm border border-slate-200 bg-slate-50 p-4 text-sm" aria-label="Saldo Physical Account">
                        <p>Saldo tersedia sumber: <strong>{{ sourceBalance === undefined ? 'Tidak tersedia' : formatRupiah(sourceBalance) }}</strong></p>
                        <p>Saldo terkini tujuan: <strong>{{ destinationBalance === undefined ? 'Tidak tersedia' : formatRupiah(destinationBalance) }}</strong></p>
                        <p v-if="balanceSnapshot" class="mt-2 text-xs text-slate-500">Snapshot dibaca: {{ utcToWibLocal(balanceSnapshot.snapshotAt).replace('T', ' ') }} WIB.</p>
                        <p v-if="balanceLoading" role="status" class="mt-2 text-xs text-slate-500">Memuat snapshot saldo...</p>
                        <p v-if="balanceError" class="mt-2 text-xs text-amber-800">{{ balanceError }}</p>
                        <p v-if="balanceGuidance" class="mt-2 text-xs text-amber-800">{{ balanceGuidance }}</p>
                        <p class="mt-2 text-xs text-slate-500">Snapshot, bukan reservasi dana. Saldo disegarkan sebelum review; backend memvalidasi ulang saat posting.</p>
                    </div>
                    <div>
                        <label
                            for="book-transfer-amount"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Amount (IDR) *
                        </label>

                        <input
                            id="book-transfer-amount"
                            v-model="form.amount"
                            type="text"
                            inputmode="numeric"
                            autocomplete="off"
                            placeholder="Contoh: 100000"
                            :disabled="formLocked"
                            :aria-invalid="!!fieldErrors.amount"
                            class="h-10 w-full rounded-sm border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50"
                        />

                        <p class="mt-1 text-xs text-slate-500">
                            Gunakan angka bulat tanpa titik, koma, atau simbol Rp.
                        </p>

                        <p
                            v-if="fieldErrors.amount"
                            role="alert"
                            class="mt-2 text-xs text-red-600"
                        >
                            {{ fieldErrors.amount }}
                        </p>
                    </div>

                    <div class="rounded-sm border border-slate-200 bg-slate-50 p-4">
                        <div class="text-xs font-semibold text-slate-700">
                            Pemindahan internal
                        </div>

                        <p class="mt-1 text-xs leading-5 text-slate-600">
                            Saldo rekening sumber berkurang dan tujuan bertambah dengan nominal yang sama. Total dana fisik tetap; saldo dan ledger Allocation tidak terpengaruh.
                            Saldo yang ditampilkan adalah snapshot, bukan reservasi dana. Waktu transaksi ditetapkan server.
                            Backend memvalidasi kecukupan saldo saat posting.
                        </p>
                    </div>

                    <div
                        v-if="!preview"
                        class="flex justify-end border-t border-slate-200 pt-5"
                    >
                        <button
                            type="submit"
                            :disabled="
                                formLocked ||
                                loadingAccounts || !!accountError || catalogRequiresRefresh || accounts.length < 2
                            "
                            class="h-10 rounded-sm bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {{ reviewing ? 'Memuat saldo...' : 'Review Book Transfer' }}
                        </button>
                    </div>
                </form>
            </div>

            <div
                v-if="preview && !pendingAttempt && !blocked && !submitting"
                class="max-w-[850px] rounded-sm border border-slate-300 bg-white"
            >
                <div class="border-b border-slate-200 px-6 py-4">
                    <h2 class="text-sm font-semibold text-slate-900">
                        Confirm Book Transfer
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        Periksa informasi berikut sebelum melakukan posting.
                    </p>
                </div>

                <div class="grid gap-5 p-6 sm:grid-cols-2">
                    <div>
                        <p class="text-xs text-slate-500">Physical Account Sumber</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedSource ? `${selectedSource.code} — ${selectedSource.name}` : preview.sourceAccountId }}
                        </p>
                    </div>

                    <div>
                        <p class="text-xs text-slate-500">Amount</p>
                        <p class="mt-1 text-lg font-semibold text-slate-900">
                            {{ formatRupiah(preview.amount) }}
                        </p>
                    </div>

                    <div>
                        <p class="text-xs text-slate-500">Physical Account Tujuan</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedDestination ? `${selectedDestination.code} — ${selectedDestination.name}` : preview.destinationAccountId }}
                        </p>
                    </div>

                </div>

                <dl v-if="reviewEstimate" class="mx-6 mb-4 grid gap-3 text-sm sm:grid-cols-2" aria-label="Estimasi saldo">
                    <div><dt>Saldo sumber: sebelum → estimasi sesudah</dt><dd class="font-medium">{{ formatRupiah(reviewEstimate.sourceBefore) }} → {{ formatRupiah(reviewEstimate.sourceAfter) }}</dd></div>
                    <div><dt>Saldo tujuan: sebelum → estimasi sesudah</dt><dd class="font-medium">{{ formatRupiah(reviewEstimate.destinationBefore) }} → {{ formatRupiah(reviewEstimate.destinationAfter) }}</dd></div>
                </dl>
                <p v-else class="mx-6 mb-4 text-sm text-amber-800">Saldo sumber dan tujuan (sebelum/sesudah): tidak tersedia. Backend memeriksa kecukupan saldo.</p>
                <p class="mx-6 mb-4 text-xs text-slate-600">Saldo adalah snapshot, bukan reservasi dana; dapat berubah sebelum posting. Backend tetap memvalidasi saldo saat posting. Total dana fisik tetap; saldo Allocation tidak berubah.</p>

                <div class="flex flex-wrap justify-end gap-3 border-t border-slate-200 px-6 py-4">
                    <button
                        type="button"
                        class="h-10 rounded-sm border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                        @click="preview = null"
                    >
                        Edit
                    </button>

                    <button
                        type="button"
                        class="h-10 rounded-sm bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800"
                        @click="confirmPosting"
                    >
                        Confirm & Post Book Transfer
                    </button>
                </div>
            </div>

            <div
                v-if="submitting"
                role="status"
                aria-live="polite"
                class="flex items-center gap-2 text-sm text-slate-600"
            >
                <LoaderCircle :size="18" class="animate-spin" />
                Memproses Book Transfer...
            </div>
        </template>
    </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { LoaderCircle } from 'lucide-vue-next';
import { USER_ROLE } from '@zhr-finance/contracts';
import AppSelect from '../components/ui/AppSelect.vue';
import { useAuthStore } from '../stores/auth.js';
import { ApiError } from '../services/api.js';
import { BookTransferValidationError, postBookTransfer } from '../services/book-transfer.js';
import { createBookTransferRecovery } from '../services/book-transfer-recovery.js';
import { listActiveCashOutAccounts } from '../services/cash-out-accounts.js';
import { readPhysicalBalances, estimateBookTransferBalances } from '../services/physical-balances.js';
import { utcToWibLocal } from '../utils/cash-in-wib.js';
import { buildBookTransferReview } from '../utils/book-transfer-review.js';
import { formatRupiah } from '../utils/money.js';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const recoveryUser = auth.user?.id;
const recoveryEpoch = auth.sessionEpoch;
const mounted = ref(true);
onUnmounted(() => { mounted.value = false; });
const recovery = createBookTransferRecovery({
    postBookTransfer, userId: recoveryUser, makeReactive: reactive,
    storage: {
        getItem: key => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value),
        removeItem: key => window.sessionStorage.removeItem(key)
    },
    navigate: target => canPost.value ? router.replace(target) : Promise.resolve({ type: 4 })
});
const form = reactive({ sourceAccountId: '', destinationAccountId: '', amount: '' });
const fieldErrors = reactive({ sourceAccountId: '', destinationAccountId: '', amount: '' });
const accounts = ref([]);
const loadingAccounts = ref(false);
const accountError = ref(''), errorMessage = ref('');
const preview = ref(null);
const catalogRequiresRefresh = ref(false);
const balanceSnapshot = ref(null), balanceLoading = ref(false), balanceError = ref('');
const reviewing = ref(false), reviewEstimate = ref(null);
let balanceRequest = 0;
const sourceBalance = computed(() => balanceSnapshot.value?.items.find(row => row.accountId === form.sourceAccountId)?.balance);
const destinationBalance = computed(() => balanceSnapshot.value?.items.find(row => row.accountId === form.destinationAccountId)?.balance);
const balanceGuidance = computed(() => estimateBookTransferBalances(balanceSnapshot.value, { ...form, amount: /^[1-9]\d*$/.test(form.amount) ? Number(form.amount) : NaN })?.error || '');
const pendingAttempt = computed(() => recovery.state.pending);
const submitting = computed(() => recovery.state.submitting);
const blocked = computed(() => recovery.state.blocked);
const blockedMessage = computed(() => recovery.state.message);
const canPost = computed(() => mounted.value && auth.isAuthenticated && auth.sessionEpoch === recoveryEpoch && auth.user?.id === recoveryUser && [USER_ROLE.ADMIN, USER_ROLE.FINANCE].includes(auth.user?.role));
const formLocked = computed(() => reviewing.value || blocked.value || !!recovery.state.confirmedId || submitting.value || preview.value !== null || pendingAttempt.value !== null);
const selectedSource = computed(() => accounts.value.find(node => node.id === form.sourceAccountId));
const selectedDestination = computed(() => accounts.value.find(node => node.id === form.destinationAccountId));
const accountOptions = computed(() => [
    { value: '', label: loadingAccounts.value ? 'Loading accounts...' : 'Select Physical Account' },
    ...accounts.value.map(account => ({ value: account.id, label: `${account.code} — ${account.name} (${account.type})` }))
]);

async function invalidateSession() {
    if (!canPost.value) return;
    auth.invalidateSession();
    try {
        const result = await router.replace({ name: 'login', query: { redirect: route.fullPath } });
        if (result) throw new Error('Login navigation unsuccessful');
    }
    catch { errorMessage.value = 'Sesi berakhir. Masuk kembali untuk melanjutkan.'; }
}

async function loadAccounts() {
    if (!canPost.value || formLocked.value || loadingAccounts.value) return;
    loadingAccounts.value = true;
    accountError.value = '';
    try {
        const result = await listActiveCashOutAccounts();
        if (canPost.value) { accounts.value = result; catalogRequiresRefresh.value = false; }
    }
    catch (error) {
        if (!canPost.value) return;
        accounts.value = [];
        if (error instanceof ApiError && error.status === 401) await invalidateSession();
        else accountError.value = 'Gagal memuat seluruh katalog rekening ACTIVE. Refresh sebelum melanjutkan.';
    } finally { loadingAccounts.value = false; }
}

async function refreshBalances() {
    const request = ++balanceRequest;
    const sourceId = form.sourceAccountId, destinationId = form.destinationAccountId;
    balanceSnapshot.value = null;
    balanceError.value = '';
    balanceLoading.value = false;
    if (!canPost.value || pendingAttempt.value || blocked.value || !sourceId || !destinationId || sourceId === destinationId) return false;
    balanceLoading.value = true;
    const current = () => request === balanceRequest && canPost.value && sourceId === form.sourceAccountId && destinationId === form.destinationAccountId;
    try {
        const snapshot = await readPhysicalBalances(sourceId, destinationId);
        if (!current()) return false;
        balanceSnapshot.value = snapshot;
        return true;
    } catch (error) {
        if (canPost.value && error instanceof ApiError && error.status === 401) { await invalidateSession(); return false; }
        if (!current()) return false;
        if (error instanceof ApiError && error.status === 409) {
            catalogRequiresRefresh.value = true;
            balanceError.value = 'Rekening tidak lagi ACTIVE. Refresh Accounts sebelum melanjutkan.';
        } else balanceError.value = 'Saldo tidak tersedia. Kecukupan saldo tetap diperiksa backend saat posting.';
        return false;
    } finally { if (request === balanceRequest) balanceLoading.value = false; }
}

watch([() => form.sourceAccountId, () => form.destinationAccountId], () => {
    if (formLocked.value) return;
    void refreshBalances();
}, { flush: 'sync' });

async function reviewPosting() {
    if (!canPost.value || formLocked.value || loadingAccounts.value || accountError.value || catalogRequiresRefresh.value) return;
    errorMessage.value = '';
    for (const key of Object.keys(fieldErrors)) fieldErrors[key] = '';
    let draft;
    try { draft = buildBookTransferReview(form, accounts.value); }
    catch (error) {
        if (error instanceof BookTransferValidationError && Object.hasOwn(fieldErrors, error.field)) fieldErrors[error.field] = error.message;
        else errorMessage.value = 'Gagal memvalidasi Book Transfer.';
        return;
    }
    const originalForm = JSON.stringify(form);
    reviewing.value = true;
    try {
        await refreshBalances();
        if (!canPost.value || JSON.stringify(form) !== originalForm || catalogRequiresRefresh.value || pendingAttempt.value || blocked.value) return;
        const estimate = estimateBookTransferBalances(balanceSnapshot.value, draft);
        if (estimate?.error) { fieldErrors.amount = estimate.error; return; }
        reviewEstimate.value = estimate;
        preview.value = draft;
    } finally { reviewing.value = false; }
}

async function sendAttempt() {
    if (!canPost.value) return;
    errorMessage.value = '';
    const result = await recovery.send();
    errorMessage.value = recovery.state.message;
    if (result?.rejected) {
        preview.value = null;
        if (result.status === 409) catalogRequiresRefresh.value = true;
    }
    if (result?.unauthorized) await invalidateSession();
}

async function confirmPosting() {
    if (!canPost.value || !preview.value || recovery.state.confirmedId || pendingAttempt.value || submitting.value || blocked.value) return;
    recovery.restore();
    if (blocked.value || pendingAttempt.value) return;
    if (typeof globalThis.crypto?.randomUUID !== 'function') {
        errorMessage.value = 'Browser tidak mendukung pembuatan UUID yang aman.';
        return;
    }
    const payload = { ...preview.value, idempotencyKey: globalThis.crypto.randomUUID() };
    if (!recovery.prepare(payload)) return;
    preview.value = null;
    await sendAttempt();
}

async function retryPending() {
    if (!canPost.value || !pendingAttempt.value || blocked.value || submitting.value) return;
    await sendAttempt();
}

onMounted(() => {
    if (!canPost.value) return;
    recovery.restore();
    const payload = pendingAttempt.value;
    if (payload) {
        form.sourceAccountId = payload.sourceAccountId;
        form.destinationAccountId = payload.destinationAccountId;
        form.amount = String(payload.amount);
    } else if (!blocked.value) {
        void loadAccounts();
    }
});
</script>
