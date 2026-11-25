
<template>
    <section class="cash-out-pilot space-y-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="text-[22px] font-semibold tracking-tight text-slate-900">
                    Cash Out
                </h1>
                <p class="mt-1 text-sm text-slate-500">
                    Catat pengeluaran dana dari rekening fisik.
                    Physical Account dan Allocation LEAF yang dipilih didebit dengan nominal yang sama.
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
                Akun ini tidak memiliki izin untuk melakukan Cash Out.
                Fitur posting hanya tersedia untuk ADMIN dan FINANCE.
            </template>
        </div>

        <template v-else>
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
                    {{ recovery.state.message || 'Percobaan Cash Out sebelumnya mungkin sudah tercatat. Jangan membuat transaksi baru untuk pengeluaran yang sama. Periksa Transaction History atau retry percobaan asli.' }}
                </p>

                <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-2" aria-label="Pending Cash Out details">
                    <div>
                        <dt class="text-xs text-amber-800">Physical Account ID</dt>
                        <dd class="mt-1 break-all font-medium text-amber-950">{{ pendingAttempt.accountId }}</dd>
                    </div>
                    <div>
                        <dt class="text-xs text-amber-800">Allocation LEAF ID</dt>
                        <dd class="mt-1 break-all font-medium text-amber-950">{{ pendingAttempt.allocationId }}</dd>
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

            <div v-if="!pendingAttempt && !blocked" class="cash-out-panel max-w-[850px] rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-6 py-5">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Cash Out Information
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
                        <AppSelect
                            v-model="form.accountId"
                            label="Physical Account *"
                            :options="accountOptions"
                            :placeholder="loadingAccounts ? 'Loading accounts...' : 'Select Physical Account'"
                            :disabled="formLocked || loadingAccounts"
                        />

                        <p
                            v-if="fieldErrors.accountId"
                            role="alert"
                            class="mt-2 text-xs text-red-600"
                        >
                            {{ fieldErrors.accountId }}
                        </p>

                        <div class="mt-2 flex items-center justify-between gap-3">
                            <p class="text-xs text-slate-500">
                                {{
                                    loadingAccounts
                                        ? 'Memuat rekening ACTIVE...'
                                        : accounts.length ? `${accounts.length} rekening aktif tersedia` : 'Tidak ada rekening ACTIVE tersedia.'
                                }}
                            </p>

                            <button
                                type="button"
                                :disabled="formLocked || loadingAccounts"
                                class="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50"
                                @click="loadAccounts"
                            >
                                Refresh Accounts
                            </button>
                        </div>

                        <p
                            v-if="accountError"
                            role="alert"
                            class="mt-2 text-xs text-red-600"
                        >
                            {{ accountError }}
                        </p>
                    </div>

                    <div>
                        <AppSelect
                            v-model="form.allocationId"
                            label="Allocation LEAF *"
                            :options="allocationOptions"
                            :placeholder="loadingAllocations ? 'Loading allocations...' : 'Select Allocation LEAF'"
                            :disabled="formLocked || loadingAllocations"
                        />
                        <p v-if="fieldErrors.allocationId" role="alert" class="mt-2 text-xs text-red-600">
                            {{ fieldErrors.allocationId }}
                        </p>
                        <div class="mt-2 flex items-center justify-between gap-3">
                            <p class="text-xs text-slate-500">
                                {{ loadingAllocations ? 'Memuat katalog Allocation LEAF...' : allocations.length ? `${allocations.length} Allocation LEAF tersedia` : 'Tidak ada Allocation LEAF ACTIVE tersedia.' }}
                            </p>
                            <button type="button" :disabled="formLocked || loadingAllocations" class="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50" @click="loadAllocations">
                                Refresh Allocations
                            </button>
                        </div>
                        <p v-if="allocationError" role="alert" class="mt-2 text-xs text-red-600">{{ allocationError }}</p>
                    </div>

                    <div>
                        <label
                            for="cash-out-amount"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Amount (IDR) *
                        </label>

                        <AppRupiahInput
                            id="cash-out-amount"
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
                        <AppDateTimePicker id="cash-out-date" v-model="form.transactionLocal" label="Transaction Date & Time (WIB) *" :disabled="formLocked" :invalid="!!fieldErrors.transactionAt" />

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

                    <div class="cash-out-description">
                        <label
                            for="cash-out-description"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Description (Optional)
                        </label>

                        <input
                            id="cash-out-description"
                            v-model="form.description"
                            type="text"
                            maxlength="500"
                            :disabled="formLocked"
                            placeholder="Keterangan pengeluaran dana"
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

                    <div class="cash-out-debit-info rounded-sm border border-slate-200 bg-slate-50 p-4">
                        <div class="text-xs font-semibold text-slate-700">
                            Debit Sources
                        </div>

                        <p class="mt-1 text-xs leading-5 text-slate-600">
                            Cash Out mengurangi saldo Physical Account dan
                            Allocation LEAF yang dipilih dengan nominal yang sama.
                            Backend memvalidasi ketersediaan kedua sumber dana saat posting.
                        </p>
                        <p class="mt-2 text-xs leading-5 text-slate-600">Saldo Physical Account dan Allocation LEAF tidak tersedia di form ini. Tidak ada dana yang direservasi saat review.</p>
                    </div>

                    <div
                        v-if="!preview"
                        class="cash-out-form-actions flex justify-end border-t border-slate-200 pt-5"
                    >
                        <button
                            type="submit"
                            :disabled="
                                formLocked ||
                                loadingAccounts || loadingAllocations ||
                                !!accountError || !!allocationError ||
                                accounts.length === 0 || allocations.length === 0
                            "
                            class="h-10 rounded-sm bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Review Cash Out
                        </button>
                    </div>
                </form>
            </div>

            <div
                v-if="preview && !pendingAttempt && !blocked && !submitting"
                ref="confirmationPanel"
                class="cash-out-review max-w-[850px] rounded-sm border border-slate-300 bg-white"
            >
                <div class="border-b border-slate-200 px-6 py-4">
                    <h2 ref="confirmationHeading" tabindex="-1" class="text-sm font-semibold text-slate-900">
                        Confirm Cash Out
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        Periksa informasi berikut sebelum melakukan posting.
                    </p>
                </div>

                <div class="grid gap-5 p-6 sm:grid-cols-2">
                    <div>
                        <p class="text-xs text-slate-500">Physical Account (Debit Source)</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedAccount ? `${selectedAccount.code} — ${selectedAccount.name}` : preview.accountId }}
                        </p>
                    </div>

                    <div class="cash-out-review-amount">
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
                        <p class="text-xs text-slate-500">Allocation LEAF (Debit Source)</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedAllocation ? allocationPathLabel(selectedAllocation) : preview.allocationId }}
                        </p>
                    </div>

                    <div v-if="preview.description" class="sm:col-span-2">
                        <p class="text-xs text-slate-500">Description</p>
                        <p class="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                            {{ preview.description || '—' }}
                        </p>
                    </div>
                </div>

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
                        Confirm & Post Cash Out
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
                Memproses Cash Out...
            </div>
        </template>
    </section>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { LoaderCircle } from 'lucide-vue-next';
import { USER_ROLE } from '@zhr-finance/contracts';
import AppSelect from '../components/ui/AppSelect.vue';
import AppRupiahInput from '../components/ui/AppRupiahInput.vue';
import AppDateTimePicker from '../components/ui/AppDateTimePicker.vue';
import { useAuthStore } from '../stores/auth.js';
import { ApiError } from '../services/api.js';
import { CashOutValidationError, postCashOut } from '../services/cash-out.js';
import { createCashOutRecovery } from '../services/cash-out-recovery.js';
import { listActiveCashOutAccounts } from '../services/cash-out-accounts.js';
import { listActiveCashOutAllocations, allocationPathLabel } from '../services/cash-out-allocations.js';
import { currentWibLocal, utcToWibLocal } from '../utils/cash-in-wib.js';
import { buildCashOutReview } from '../utils/cash-out-review.js';
import { formatRupiah } from '../utils/money.js';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const recoveryUser = auth.user?.id;
const recovery = createCashOutRecovery({
    postCashOut, userId: recoveryUser, makeReactive: reactive,
    storage: {
        getItem: key => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value),
        removeItem: key => window.sessionStorage.removeItem(key)
    },
    navigate: target => router.replace(target)
});
const form = reactive({ accountId: '', allocationId: '', amount: '', transactionLocal: currentWibLocal(), description: '' });
const fieldErrors = reactive({ accountId: '', allocationId: '', amount: '', transactionAt: '', description: '' });
const accounts = ref([]), allocations = ref([]);
const loadingAccounts = ref(false), loadingAllocations = ref(false);
const accountError = ref(''), allocationError = ref(''), errorMessage = ref('');
const preview = ref(null);
const confirmationPanel = ref(null), confirmationHeading = ref(null);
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
const canPost = computed(() => auth.isAuthenticated && auth.user?.id === recoveryUser && [USER_ROLE.ADMIN, USER_ROLE.FINANCE].includes(auth.user?.role));
const formLocked = computed(() => blocked.value || submitting.value || preview.value !== null || pendingAttempt.value !== null);
const selectedAccount = computed(() => accounts.value.find(account => account.id === form.accountId));
const selectedAllocation = computed(() => allocations.value.find(allocation => allocation.id === form.allocationId));
const accountOptions = computed(() => [
    ...accounts.value.map(account => ({ value: account.id, label: `${account.code} — ${account.name} (${account.type})` }))
]);
const allocationOptions = computed(() => [
    ...allocations.value.map(allocation => ({ value: allocation.id, label: allocationPathLabel(allocation) }))
]);

async function invalidateSession() {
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
    try { accounts.value = await listActiveCashOutAccounts(); }
    catch (error) {
        accounts.value = [];
        if (error instanceof ApiError && error.status === 401) await invalidateSession();
        else accountError.value = 'Gagal memuat seluruh rekening ACTIVE. Refresh sebelum melanjutkan.';
    } finally { loadingAccounts.value = false; }
}

async function loadAllocations() {
    if (!canPost.value || formLocked.value || loadingAllocations.value) return;
    loadingAllocations.value = true;
    allocationError.value = '';
    try { allocations.value = await listActiveCashOutAllocations(); }
    catch (error) {
        allocations.value = [];
        if (error instanceof ApiError && error.status === 401) await invalidateSession();
        else allocationError.value = error instanceof ApiError && error.code === 'CATALOG_CHANGED'
            ? 'Katalog berubah berulang kali. Refresh Allocations sebelum melanjutkan.'
            : 'Gagal memuat seluruh katalog Allocation LEAF. Refresh sebelum melanjutkan.';
    } finally { loadingAllocations.value = false; }
}

function reviewPosting() {
    if (!canPost.value || formLocked.value || loadingAccounts.value || loadingAllocations.value || accountError.value || allocationError.value) return;
    errorMessage.value = '';
    for (const key of Object.keys(fieldErrors)) fieldErrors[key] = '';
    try { preview.value = buildCashOutReview(form, accounts.value, allocations.value); void scrollToConfirmation(preview.value); }
    catch (error) {
        if (error instanceof CashOutValidationError && Object.hasOwn(fieldErrors, error.field)) fieldErrors[error.field] = error.message;
        else errorMessage.value = 'Gagal memvalidasi Cash Out.';
    }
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
    if (result?.rejected) preview.value = null;
    if (result?.unauthorized) await invalidateSession();
}

async function confirmPosting() {
    if (!canPost.value || !preview.value || pendingAttempt.value || submitting.value || blocked.value) return;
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
        form.accountId = payload.accountId;
        form.allocationId = payload.allocationId;
        form.amount = String(payload.amount);
        form.transactionLocal = utcToWibLocal(payload.transactionAt);
        form.description = payload.description ?? '';
    } else if (!blocked.value) {
        void loadAccounts();
        void loadAllocations();
    }
});
</script>

<style scoped>
.cash-out-review { scroll-margin-top: calc(var(--navbar-height) + var(--space-4)); }
.cash-out-pilot { width: 100%; max-width: 1100px; min-width: 0; margin-inline: auto; }
/* Desktop presentation only; the posting/recovery state machine is unchanged. */
@media (min-width: 768px) {
    .cash-out-pilot { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: 0 4px 12px #0f172a0d; min-width: 0; }
    .cash-out-pilot h1 { font-size: var(--page-title-size); }
    .cash-out-pilot > div { border-radius: 8px; }
    .cash-out-panel, .cash-out-review { width: 100%; max-width: none; }
    .cash-out-panel > div:first-child, .cash-out-review > div:first-child { padding: var(--space-4) var(--space-5); }
    .cash-out-panel form { padding: var(--space-5); }
    .cash-out-panel form > :not(:last-child) { margin-block-end: 0; }
    .cash-out-panel form > * + * { margin-block-start: var(--space-4); }
    .cash-out-empty-account :deep(.app-select-trigger:not(:disabled) .app-select-value) { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .cash-out-pilot label { margin-bottom: 6px; }
    .cash-out-pilot :is(input, textarea, button), .cash-out-pilot :deep(a) { border-radius: 5px; }
    .cash-out-pilot input { height: var(--control-height); }
    .cash-out-pilot textarea { min-height: 80px; }
    .cash-out-pilot :is(input, textarea) { border-width: 1px; box-shadow: none; }
    .cash-out-pilot :is(input, textarea)::placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .cash-out-pilot :is(input, textarea):focus:not(:disabled), .cash-out-pilot :deep(.app-select-trigger:focus:not(:disabled)) { border: 2px solid var(--color-primary); outline: none; box-shadow: none; padding-inline: calc(var(--space-3) - 1px); }
    .cash-out-pilot textarea:focus:not(:disabled) { padding-block: calc(var(--space-2) - 1px); }
    .cash-out-pilot :is(input, textarea)[aria-invalid="true"] { border-color: var(--color-danger); }
    .cash-out-pilot button { min-height: 36px; }
    .cash-out-pilot button.h-10 { height: var(--control-height); }
    .cash-out-pilot :is(button, a):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .cash-out-pilot button:disabled { opacity: .5; }
    .cash-out-pilot #cash-out-amount { font-variant-numeric: tabular-nums; font-weight: 500; }
    .cash-out-panel .cash-out-debit-info { border-radius: 5px; border: 0; border-left: 2px solid var(--color-control-border); padding: var(--space-3) var(--space-4); }
    .cash-out-review > .grid { padding: var(--space-5); gap: var(--space-4) var(--space-6); }
    .cash-out-review > .grid > div { min-width: 0; overflow-wrap: anywhere; }
    .cash-out-review-amount > p:last-child { font-size: var(--kpi-size); font-variant-numeric: tabular-nums; line-height: 1.3; }
    .cash-out-review > div:last-child { padding: var(--space-4) var(--space-5); gap: var(--space-2); }
    .cash-out-pilot [role="alert"] { line-height: 1.6; }
}
@media (min-width: 1024px) {
    .cash-out-panel form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4) var(--space-6); align-items: start; }
    .cash-out-panel form > * { min-width: 0; margin-block: 0; }
    .cash-out-panel form > * + * { margin-block-start: 0; }
    .cash-out-panel .cash-out-description, .cash-out-panel .cash-out-debit-info, .cash-out-panel .cash-out-form-actions { grid-column: 1 / -1; }
    .cash-out-panel .cash-out-form-actions { padding-top: var(--space-4); }
}
@media (min-width: 768px) and (prefers-reduced-motion: reduce) { .cash-out-pilot .animate-spin { animation: none; } }

</style>
