
<template>
    <section class="space-y-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="text-[22px] font-semibold tracking-tight text-slate-900">
                    Reallocation
                </h1>
                <p class="mt-1 text-sm text-slate-500">
                    Pindahkan dana antar Allocation LEAF. Saldo rekening fisik tidak berubah.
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
                Akun ini tidak memiliki izin untuk melakukan Reallocation.
                Fitur posting hanya tersedia untuk ADMIN dan FINANCE.
            </template>
        </div>

        <template v-else>
            <div v-if="recovery.state.confirmedId && !blocked" role="status" class="rounded-sm border border-green-200 bg-green-50 p-5 text-sm text-green-900">
                Reallocation berhasil diposting. ID: {{ recovery.state.confirmedId }}.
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
                    Status posting belum dapat dipastikan
                </h2>

                <p class="mt-2 text-sm leading-6 text-amber-800">
                    {{ recovery.state.message || 'Percobaan Reallocation sebelumnya mungkin sudah tercatat. Jangan membuat transaksi baru untuk pemindahan yang sama. Periksa Transaction History atau retry percobaan asli.' }}
                </p>

                <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-2" aria-label="Pending Reallocation details">
                    <div>
                        <dt class="text-xs text-amber-800">Allocation LEAF Sumber ID</dt>
                        <dd class="mt-1 break-all font-medium text-amber-950">{{ pendingAttempt.sourceAllocationId }}</dd>
                    </div>
                    <div>
                        <dt class="text-xs text-amber-800">Allocation LEAF Tujuan ID</dt>
                        <dd class="mt-1 break-all font-medium text-amber-950">{{ pendingAttempt.destinationAllocationId }}</dd>
                    </div>
                    <div>
                        <dt class="text-xs text-amber-800">Amount (IDR)</dt>
                        <dd class="mt-1 font-medium text-amber-950">{{ formatRupiah(pendingAttempt.amount) }}</dd>
                    </div>
                    <div>
                        <dt class="text-xs text-amber-800">Transaction Date &amp; Time (WIB)</dt>
                        <dd class="mt-1 font-medium text-amber-950">{{ pendingDateWib }}</dd>
                    </div>
                    <div class="sm:col-span-2">
                        <dt class="text-xs text-amber-800">Description</dt>
                        <dd class="mt-1 whitespace-pre-wrap break-words text-amber-950">{{ pendingAttempt.description || '—' }}</dd>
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
                        Reallocation Information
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
                        <AppSelect v-model="form.sourceAllocationId" label="Allocation LEAF Sumber *"
                            :options="allocationOptions" :disabled="formLocked || loadingAllocations" />
                        <p v-if="fieldErrors.sourceAllocationId" role="alert" class="mt-2 text-xs text-red-600">{{ fieldErrors.sourceAllocationId }}</p>
                    </div>

                    <div>
                        <AppSelect
                            v-model="form.destinationAllocationId"
                            label="Allocation LEAF Tujuan *"
                            :options="allocationOptions"
                            :disabled="formLocked || loadingAllocations"
                        />
                        <p v-if="selectedAllocation" class="mt-2 break-words text-xs text-slate-600">
                            {{ allocationPathLabel(selectedAllocation) }}
                        </p>
                        <p v-if="fieldErrors.destinationAllocationId" role="alert" class="mt-2 text-xs text-red-600">
                            {{ fieldErrors.destinationAllocationId }}
                        </p>
                        <div class="mt-2 flex items-center justify-between gap-3">
                            <p class="text-xs text-slate-500">
                                {{ loadingAllocations ? 'Memuat katalog Allocation LEAF...' : allocations.length >= 2 ? `${allocations.length} Allocation LEAF tersedia` : allocations.length === 1 ? 'Diperlukan dua Allocation LEAF berbeda untuk pemindahan.' : 'Tidak ada Allocation LEAF ACTIVE tersedia.' }}
                            </p>
                            <button type="button" :disabled="formLocked || loadingAllocations" class="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50" @click="loadAllocations">
                                Refresh Allocations
                            </button>
                        </div>
                        <p v-if="catalogRequiresRefresh" class="mt-2 text-xs text-amber-800">Konflik posting. Refresh Allocations secara eksplisit sebelum review ulang.</p>
                        <p v-if="allocationError" role="alert" class="mt-2 text-xs text-red-600">{{ allocationError }}</p>
                    </div>

                    <div class="rounded-sm border border-slate-200 bg-slate-50 p-4 text-sm" aria-label="Saldo Allocation">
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
                            for="reallocation-amount"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Amount (IDR) *
                        </label>

                        <input
                            id="reallocation-amount"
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

                    <div>
                        <label
                            for="reallocation-date"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Transaction Date & Time (WIB) *
                        </label>

                        <input
                            id="reallocation-date"
                            v-model="form.transactionLocal"
                            type="datetime-local"
                            step="60"
                            :disabled="formLocked"
                            :aria-invalid="!!fieldErrors.transactionAt"
                            class="h-10 w-full rounded-sm border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50"
                        />

                        <p class="mt-1 text-xs text-slate-500">
                            Zona waktu tetap Asia/Jakarta (UTC+07:00).
                        </p>

                        <p
                            v-if="fieldErrors.transactionAt"
                            role="alert"
                            class="mt-2 text-xs text-red-600"
                        >
                            {{ fieldErrors.transactionAt }}
                        </p>
                    </div>

                    <div>
                        <label
                            for="reallocation-description"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Description (Optional)
                        </label>

                        <textarea
                            id="reallocation-description"
                            v-model="form.description"
                            rows="3"
                            maxlength="500"
                            :disabled="formLocked"
                            placeholder="Keterangan pemindahan dana"
                            class="w-full resize-y rounded-sm border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50"
                        ></textarea>

                        <p
                            v-if="fieldErrors.description"
                            role="alert"
                            class="mt-1 text-xs text-red-600"
                        >
                            {{ fieldErrors.description }}
                        </p>
                    </div>

                    <div class="rounded-sm border border-slate-200 bg-slate-50 p-4">
                        <div class="text-xs font-semibold text-slate-700">
                            Pemindahan internal
                        </div>

                        <p class="mt-1 text-xs leading-5 text-slate-600">
                            Allocation sumber berkurang dan tujuan bertambah dengan nominal yang sama.
                            Rekening fisik tidak berubah.
                            Saldo adalah snapshot, bukan reservasi dana. Backend memvalidasi kecukupan saldo saat posting.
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
                                loadingAllocations || !!allocationError || catalogRequiresRefresh || allocations.length < 2
                            "
                            class="h-10 rounded-sm bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {{ reviewing ? 'Memuat saldo...' : 'Review Reallocation' }}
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
                        Confirm Reallocation
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        Periksa informasi berikut sebelum melakukan posting.
                    </p>
                </div>

                <div class="grid gap-5 p-6 sm:grid-cols-2">
                    <div>
                        <p class="text-xs text-slate-500">Allocation LEAF Sumber</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedSource ? allocationPathLabel(selectedSource) : preview.sourceAllocationId }}
                        </p>
                    </div>

                    <div>
                        <p class="text-xs text-slate-500">Amount</p>
                        <p class="mt-1 text-lg font-semibold text-slate-900">
                            {{ formatRupiah(preview.amount) }}
                        </p>
                    </div>

                    <div>
                        <p class="text-xs text-slate-500">Transaction Date (WIB)</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ form.transactionLocal.replace('T', ' ') }}
                        </p>
                    </div>

                    <div>
                        <p class="text-xs text-slate-500">Allocation LEAF Tujuan</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedAllocation ? allocationPathLabel(selectedAllocation) : preview.destinationAllocationId }}
                        </p>
                    </div>

                    <div class="sm:col-span-2">
                        <p class="text-xs text-slate-500">Description</p>
                        <p class="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                            {{ preview.description || '—' }}
                        </p>
                    </div>
                </div>

                <dl v-if="reviewEstimate" class="mx-6 mb-4 grid gap-3 text-sm sm:grid-cols-2" aria-label="Estimasi saldo">
                    <div><dt>Saldo sumber: sebelum → estimasi sesudah</dt><dd class="font-medium">{{ formatRupiah(reviewEstimate.sourceBefore) }} → {{ formatRupiah(reviewEstimate.sourceAfter) }}</dd></div>
                    <div><dt>Saldo tujuan: sebelum → estimasi sesudah</dt><dd class="font-medium">{{ formatRupiah(reviewEstimate.destinationBefore) }} → {{ formatRupiah(reviewEstimate.destinationAfter) }}</dd></div>
                </dl>
                <p v-else class="mx-6 mb-4 text-sm text-amber-800">Saldo sumber dan tujuan (sebelum/sesudah): tidak tersedia. Backend memeriksa kecukupan saldo.</p>
                <p class="mx-6 mb-4 text-xs text-slate-600">Saldo adalah snapshot, bukan reservasi dana; dapat berubah sebelum posting. Backend tetap memvalidasi saldo saat posting. Rekening fisik tidak berubah.</p>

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
                        Confirm & Post Reallocation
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
                Memproses Reallocation...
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
import { ReallocationValidationError, postReallocation } from '../services/reallocation.js';
import { createReallocationRecovery } from '../services/reallocation-recovery.js';
import { listActiveCashOutAllocations, allocationPathLabel } from '../services/cash-out-allocations.js';
import { currentWibLocal, utcToWibLocal } from '../utils/cash-in-wib.js';
import { readAllocationBalances, estimateReallocationBalances } from '../services/allocation-balances.js';
import { buildReallocationReview } from '../utils/reallocation-review.js';
import { formatRupiah } from '../utils/money.js';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const recoveryUser = auth.user?.id;
const recoveryEpoch = auth.sessionEpoch;
const mounted = ref(true);
onUnmounted(() => { mounted.value = false; });
const recovery = createReallocationRecovery({
    postReallocation, userId: recoveryUser, makeReactive: reactive,
    storage: {
        getItem: key => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value),
        removeItem: key => window.sessionStorage.removeItem(key)
    },
    navigate: target => canPost.value ? router.replace(target) : Promise.resolve({ type: 4 })
});
const form = reactive({ sourceAllocationId: '', destinationAllocationId: '', amount: '', transactionLocal: currentWibLocal(), description: '' });
const fieldErrors = reactive({ sourceAllocationId: '', destinationAllocationId: '', amount: '', transactionAt: '', description: '' });
const allocations = ref([]);
const loadingAllocations = ref(false);
const allocationError = ref(''), errorMessage = ref('');
const preview = ref(null);
const catalogRequiresRefresh = ref(false);
const balanceSnapshot = ref(null), balanceLoading = ref(false), balanceError = ref('');
const reviewing = ref(false), reviewEstimate = ref(null);
let balanceRequest = 0;
const sourceBalance = computed(() => balanceSnapshot.value?.items.find(row => row.allocationId === form.sourceAllocationId)?.balance);
const destinationBalance = computed(() => balanceSnapshot.value?.items.find(row => row.allocationId === form.destinationAllocationId)?.balance);
const balanceGuidance = computed(() => estimateReallocationBalances(balanceSnapshot.value, { ...form, amount: /^[1-9]\d*$/.test(form.amount) ? Number(form.amount) : NaN })?.error || '');
const pendingAttempt = computed(() => recovery.state.pending);
const pendingDateWib = computed(() => {
    const timestamp = pendingAttempt.value?.transactionAt;
    if (!timestamp) return '';
    // Preserve original seconds/milliseconds while reusing the fixed WIB conversion.
    return `${utcToWibLocal(timestamp).replace('T', ' ')}${timestamp.slice(16, -1)} WIB`;
});
const submitting = computed(() => recovery.state.submitting);
const blocked = computed(() => recovery.state.blocked);
const blockedMessage = computed(() => recovery.state.message);
const canPost = computed(() => mounted.value && auth.isAuthenticated && auth.sessionEpoch === recoveryEpoch && auth.user?.id === recoveryUser && [USER_ROLE.ADMIN, USER_ROLE.FINANCE].includes(auth.user?.role));
const formLocked = computed(() => reviewing.value || blocked.value || !!recovery.state.confirmedId || submitting.value || preview.value !== null || pendingAttempt.value !== null);
const selectedSource = computed(() => allocations.value.find(node => node.id === form.sourceAllocationId));
const selectedAllocation = computed(() => allocations.value.find(node => node.id === form.destinationAllocationId));
const allocationOptions = computed(() => [
    { value: '', label: loadingAllocations.value ? 'Loading allocations...' : 'Select Allocation LEAF' },
    ...allocations.value.map(allocation => ({ value: allocation.id, label: allocationPathLabel(allocation) }))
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

async function loadAllocations() {
    if (!canPost.value || formLocked.value || loadingAllocations.value) return;
    loadingAllocations.value = true;
    allocationError.value = '';
    try {
        const result = await listActiveCashOutAllocations();
        if (canPost.value) { allocations.value = result; catalogRequiresRefresh.value = false; }
    }
    catch (error) {
        if (!canPost.value) return;
        allocations.value = [];
        if (error instanceof ApiError && error.status === 401) await invalidateSession();
        else allocationError.value = error instanceof ApiError && error.code === 'CATALOG_CHANGED'
            ? 'Katalog berubah berulang kali. Refresh Allocations sebelum melanjutkan.'
            : 'Gagal memuat seluruh katalog Allocation LEAF. Refresh sebelum melanjutkan.';
    } finally { loadingAllocations.value = false; }
}

async function refreshBalances() {
    const request = ++balanceRequest;
    const sourceId = form.sourceAllocationId, destinationId = form.destinationAllocationId;
    balanceSnapshot.value = null;
    balanceError.value = '';
    balanceLoading.value = false;
    if (!canPost.value || pendingAttempt.value || blocked.value || !sourceId || !destinationId || sourceId === destinationId) return false;
    balanceLoading.value = true;
    const current = () => request === balanceRequest && canPost.value && sourceId === form.sourceAllocationId && destinationId === form.destinationAllocationId;
    try {
        const snapshot = await readAllocationBalances(sourceId, destinationId);
        if (!current()) return false;
        balanceSnapshot.value = snapshot;
        return true;
    } catch (error) {
        if (!current()) return false;
        if (error instanceof ApiError && error.status === 401) await invalidateSession();
        else if (error instanceof ApiError && error.status === 409) {
            catalogRequiresRefresh.value = true;
            balanceError.value = 'Allocation tidak lagi memenuhi syarat. Refresh Allocations sebelum melanjutkan.';
        } else balanceError.value = 'Saldo tidak tersedia. Kecukupan saldo tetap diperiksa backend saat posting.';
        return false;
    } finally { if (request === balanceRequest) balanceLoading.value = false; }
}

watch([() => form.sourceAllocationId, () => form.destinationAllocationId], () => {
    if (formLocked.value) return;
    void refreshBalances();
}, { flush: 'sync' });

async function reviewPosting() {
    if (!canPost.value || formLocked.value || loadingAllocations.value || allocationError.value || catalogRequiresRefresh.value) return;
    errorMessage.value = '';
    for (const key of Object.keys(fieldErrors)) fieldErrors[key] = '';
    let draft;
    try { draft = buildReallocationReview(form, allocations.value); }
    catch (error) {
        if (error instanceof ReallocationValidationError && Object.hasOwn(fieldErrors, error.field)) fieldErrors[error.field] = error.message;
        else errorMessage.value = 'Gagal memvalidasi Reallocation.';
        return;
    }
    const originalForm = JSON.stringify(form);
    reviewing.value = true;
    try {
        await refreshBalances();
        if (!canPost.value || JSON.stringify(form) !== originalForm || catalogRequiresRefresh.value || pendingAttempt.value || blocked.value) return;
        const estimate = estimateReallocationBalances(balanceSnapshot.value, draft);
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
        form.sourceAllocationId = payload.sourceAllocationId;
        form.destinationAllocationId = payload.destinationAllocationId;
        form.amount = String(payload.amount);
        form.transactionLocal = utcToWibLocal(payload.transactionAt);
        form.description = payload.description ?? '';
    } else if (!blocked.value) {
        void loadAllocations();
    }
});
</script>
