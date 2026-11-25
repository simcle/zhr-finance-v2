
<template>
    <section class="reallocation-pilot space-y-5">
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

            <div v-if="!pendingAttempt && !blocked && !recovery.state.confirmedId" class="reallocation-panel max-w-[850px] rounded-sm border border-slate-200 bg-white">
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
                            :options="allocationOptions" :placeholder="loadingAllocations ? 'Loading allocations...' : 'Select Allocation LEAF'" :disabled="formLocked || loadingAllocations" />
                        <p v-if="fieldErrors.sourceAllocationId" role="alert" class="mt-2 text-xs text-red-600">{{ fieldErrors.sourceAllocationId }}</p>
                    </div>

                    <div>
                        <AppSelect
                            v-model="form.destinationAllocationId"
                            label="Allocation LEAF Tujuan *"
                            :options="allocationOptions" :placeholder="loadingAllocations ? 'Loading allocations...' : 'Select Allocation LEAF'"
                            :disabled="formLocked || loadingAllocations"
                        />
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

                    <div class="reallocation-balances rounded-sm border border-slate-200 bg-slate-50 p-4 text-sm" aria-label="Saldo Allocation">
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

                        <AppRupiahInput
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
                            Masukkan nominal dalam Rupiah, contoh 10.000. Tanpa desimal.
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
                        <AppDateTimePicker id="reallocation-date" v-model="form.transactionLocal" label="Transaction Date & Time (WIB) *" :disabled="formLocked" :invalid="!!fieldErrors.transactionAt" />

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

                    <div class="reallocation-description">
                        <label
                            for="reallocation-description"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Description (Optional)
                        </label>

                        <input
                            id="reallocation-description"
                            v-model="form.description"
                            type="text"
                            maxlength="500"
                            :disabled="formLocked"
                            placeholder="Keterangan pemindahan dana"
                            class="h-10 w-full rounded-sm border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-600 disabled:bg-slate-50"
                        />

                        <p
                            v-if="fieldErrors.description"
                            role="alert"
                            class="mt-1 text-xs text-red-600"
                        >
                            {{ fieldErrors.description }}
                        </p>
                    </div>

                    <div class="reallocation-debit-info rounded-sm border border-slate-200 bg-slate-50 p-4">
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
                        class="reallocation-form-actions flex justify-end border-t border-slate-200 pt-5"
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
                ref="confirmationPanel"
                class="reallocation-review max-w-[850px] rounded-sm border border-slate-300 bg-white"
            >
                <div class="border-b border-slate-200 px-6 py-4">
                    <h2 ref="confirmationHeading" tabindex="-1" class="text-sm font-semibold text-slate-900">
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

                    <div class="reallocation-review-amount">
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
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { LoaderCircle } from 'lucide-vue-next';
import { USER_ROLE } from '@zhr-finance/contracts';
import AppSelect from '../components/ui/AppSelect.vue';
import AppRupiahInput from '../components/ui/AppRupiahInput.vue';
import AppDateTimePicker from '../components/ui/AppDateTimePicker.vue';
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
const confirmationPanel = ref(null), confirmationHeading = ref(null);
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
        void scrollToConfirmation(preview.value);
    } finally { reviewing.value = false; }
}

async function scrollToConfirmation(review) {
    await nextTick();
    if (preview.value !== review || pendingAttempt.value || submitting.value || blocked.value) return;
    const panel = confirmationPanel.value;
    if (!panel) return;
    const reducedMotion = panel.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    panel.scrollIntoView?.({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    confirmationHeading.value?.focus?.({ preventScroll: true });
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

<style scoped>
.reallocation-review { scroll-margin-top: calc(var(--navbar-height) + var(--space-4)); }
.reallocation-pilot { width: 100%; max-width: 1100px; min-width: 0; margin-inline: auto; }
/* Desktop presentation only; the posting/recovery state machine is unchanged. */
@media (min-width: 768px) {
    .reallocation-pilot { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: 0 4px 12px #0f172a0d; min-width: 0; }
    .reallocation-pilot h1 { font-size: var(--page-title-size); }
    .reallocation-pilot > div { border-radius: 8px; }
    .reallocation-panel, .reallocation-review { width: 100%; max-width: none; }
    .reallocation-panel > div:first-child, .reallocation-review > div:first-child { padding: var(--space-4) var(--space-5); }
    .reallocation-panel form { padding: var(--space-5); }
    .reallocation-panel form > :not(:last-child) { margin-block-end: 0; }
    .reallocation-panel form > * + * { margin-block-start: var(--space-4); }
    .reallocation-empty-account :deep(.app-select-trigger:not(:disabled) .app-select-value) { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .reallocation-pilot label { margin-bottom: 6px; }
    .reallocation-pilot :is(input, textarea, button), .reallocation-pilot :deep(a) { border-radius: 5px; }
    .reallocation-pilot input { height: var(--control-height); }
    .reallocation-pilot textarea { min-height: 80px; }
    .reallocation-pilot :is(input, textarea) { border-width: 1px; box-shadow: none; }
    .reallocation-pilot :is(input, textarea)::placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .reallocation-pilot :is(input, textarea):focus:not(:disabled), .reallocation-pilot :deep(.app-select-trigger:focus:not(:disabled)) { border: 2px solid var(--color-primary); outline: none; box-shadow: none; padding-inline: calc(var(--space-3) - 1px); }
    .reallocation-pilot textarea:focus:not(:disabled) { padding-block: calc(var(--space-2) - 1px); }
    .reallocation-pilot :is(input, textarea)[aria-invalid="true"] { border-color: var(--color-danger); }
    .reallocation-pilot button { min-height: 36px; }
    .reallocation-pilot button.h-10 { height: var(--control-height); }
    .reallocation-pilot :is(button, a):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .reallocation-pilot button:disabled { opacity: .5; }
    .reallocation-pilot #reallocation-amount { font-variant-numeric: tabular-nums; font-weight: 500; }
    .reallocation-panel .reallocation-debit-info { border-radius: 5px; border: 0; border-left: 2px solid var(--color-control-border); padding: var(--space-3) var(--space-4); }
    .reallocation-review > .grid { padding: var(--space-5); gap: var(--space-4) var(--space-6); }
    .reallocation-review > .grid > div { min-width: 0; overflow-wrap: anywhere; }
    .reallocation-review-amount > p:last-child { font-size: var(--kpi-size); font-variant-numeric: tabular-nums; line-height: 1.3; }
    .reallocation-review > div:last-child { padding: var(--space-4) var(--space-5); gap: var(--space-2); }
    .reallocation-pilot [role="alert"] { line-height: 1.6; }
}
@media (min-width: 1024px) {
    .reallocation-panel form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4) var(--space-6); align-items: start; }
    .reallocation-panel form > * { min-width: 0; margin-block: 0; }
    .reallocation-panel form > * + * { margin-block-start: 0; }
    .reallocation-panel .reallocation-balances, .reallocation-panel .reallocation-description, .reallocation-panel .reallocation-debit-info, .reallocation-panel .reallocation-form-actions { grid-column: 1 / -1; }
    .reallocation-panel .reallocation-form-actions { padding-top: var(--space-4); }
}
@media (min-width: 768px) and (prefers-reduced-motion: reduce) { .reallocation-pilot .animate-spin { animation: none; } }


@media (min-width: 768px) {
    .reallocation-balances { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: var(--space-2) var(--space-5); }
    .reallocation-balances > p:nth-child(-n+2) { min-width: 0; padding-left: var(--space-3); border-left: 2px solid var(--color-control-border); }
    .reallocation-balances > p:nth-child(n+3) { grid-column: 1 / -1; margin-top: 0; }
    .reallocation-review dl[aria-label="Estimasi saldo"] { margin-inline: var(--space-5); padding: var(--space-3); background: var(--color-canvas); border-radius: 5px; }
    .reallocation-review dl[aria-label="Estimasi saldo"] dd { margin-top: var(--space-1); font-variant-numeric: tabular-nums; }
}
</style>
