
<template>
    <section class="cash-in-pilot space-y-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="text-[22px] font-semibold tracking-tight text-slate-900">
                    Cash In
                </h1>
                <p class="mt-1 text-sm text-slate-500">
                    Catat penerimaan dana ke rekening fisik.
                    Distribusi alokasi diproses otomatis oleh backend.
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
            Akun ini tidak memiliki izin untuk melakukan Cash In.
            Fitur posting hanya tersedia untuk ADMIN dan FINANCE.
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
                    Percobaan Cash In sebelumnya mungkin sudah tercatat.
                    Jangan membuat transaksi baru untuk penerimaan yang sama.
                    Anda dapat memeriksa Transaction History atau mengirim
                    ulang percobaan yang sama dengan idempotency key asli.
                </p>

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
                v-if="errorMessage && !blocked"
                role="alert"
                class="rounded-sm border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
                {{ errorMessage }}
            </div>

            <div class="cash-in-panel max-w-[850px] rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-6 py-5">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Cash In Information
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
                    <div :class="{ 'cash-in-empty-account': !form.accountId }">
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
                                        : `${accounts.length} rekening aktif tersedia`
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
                        <label
                            for="cash-in-amount"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Amount (IDR) *
                        </label>

                        <AppRupiahInput
                            id="cash-in-amount"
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
                        <AppDateTimePicker
                            id="cash-in-date"
                            v-model="form.transactionLocal"
                            label="Transaction Date & Time (WIB) *"
                            :disabled="formLocked"
                            :invalid="!!fieldErrors.transactionAt"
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
                            for="cash-in-description"
                            class="mb-2 block text-xs font-medium text-slate-700"
                        >
                            Description (Optional)
                        </label>

                        <input
                            id="cash-in-description"
                            v-model="form.description"
                            type="text"
                            maxlength="500"
                            :disabled="formLocked"
                            placeholder="Keterangan penerimaan dana"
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

                    <div class="cash-in-allocation rounded-sm border border-slate-200 bg-slate-50 p-4">
                        <div class="text-xs font-semibold text-slate-700">
                            Automatic Allocation
                        </div>

                        <p class="mt-1 text-xs leading-5 text-slate-600">
                            Allocation Policy dan pembagian ke LEAF ditentukan
                            oleh backend saat Cash In diposting. Tidak tersedia
                            pengaturan saldo atau persentase alokasi dalam form ini.
                        </p>
                    </div>

                    <div
                        v-if="!preview"
                        class="cash-in-form-actions flex justify-end border-t border-slate-200 pt-5"
                    >
                        <button
                            type="submit"
                            :disabled="
                                formLocked ||
                                loadingAccounts ||
                                !!accountError ||
                                accounts.length === 0
                            "
                            class="h-10 rounded-sm bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Review Cash In
                        </button>
                    </div>
                </form>
            </div>

            <div
                v-if="preview && !pendingAttempt"
                ref="confirmationPanel"
                class="cash-in-review max-w-[850px] rounded-sm border border-slate-300 bg-white"
            >
                <div class="border-b border-slate-200 px-6 py-4">
                    <h2 ref="confirmationHeading" tabindex="-1" class="text-sm font-semibold text-slate-900">
                        Confirm Cash In
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        Periksa informasi berikut sebelum melakukan posting.
                    </p>
                </div>

                <div class="grid gap-5 p-6 sm:grid-cols-2">
                    <div>
                        <p class="text-xs text-slate-500">Physical Account</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            {{ selectedAccount ? `${selectedAccount.code} — ${selectedAccount.name}` : preview.accountId }}
                        </p>
                    </div>

                    <div class="cash-in-review-amount">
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
                        <p class="text-xs text-slate-500">Origin</p>
                        <p class="mt-1 text-sm font-medium text-slate-800">
                            MANUAL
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
                        Confirm & Post Cash In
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
                Memproses Cash In...
            </div>
        </template>
    </section>
</template>

<script setup>
import {
    computed,
    onMounted,
    nextTick,
    reactive,
    ref
} from 'vue';

import {
    RouterLink,
    useRoute,
    useRouter
} from 'vue-router';

import {
    LoaderCircle
} from 'lucide-vue-next';

import {
    USER_ROLE
} from '@zhr-finance/contracts';

import { createCashInRecovery, toClientInput } from '../services/cash-in-recovery.js';

import AppSelect from '../components/ui/AppSelect.vue';
import AppDateTimePicker from '../components/ui/AppDateTimePicker.vue';
import AppRupiahInput from '../components/ui/AppRupiahInput.vue';

import {
    useAuthStore
} from '../stores/auth.js';

import {
    ApiError
} from '../services/api.js';

import {
    CashInValidationError,
    normalizeCashInInput,
    postCashIn
} from '../services/cash-in.js';

import {
    listActiveCashInAccounts
} from '../services/cash-in-accounts.js';

import {
    currentWibLocal,
    utcToWibLocal,
    wibLocalToUtcIso
} from '../utils/cash-in-wib.js';

import {
    formatRupiah
} from '../utils/money.js';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();

const PREVIEW_KEY = '00000000-0000-4000-8000-000000000000';
const recovery = createCashInRecovery({
    postCashIn,
    makeReactive: reactive,
    storage: {
        getItem: (key) => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value),
        removeItem: (key) => window.sessionStorage.removeItem(key)
    },
    navigate: (target) => router.replace(target),
    userId: auth.user?.id
});


const form = reactive({
    accountId: '',
    amount: '',
    transactionLocal: currentWibLocal(),
    description: ''
});

const fieldErrors = reactive({
    accountId: '',
    amount: '',
    transactionAt: '',
    description: ''
});

const accounts = ref([]);
const loadingAccounts = ref(false);
const accountError = ref('');
const errorMessage = ref('');

const preview = ref(null);
const confirmationPanel = ref(null), confirmationHeading = ref(null);
const pendingAttempt = computed(() => recovery.state.pending);
const submitting = computed(() => recovery.state.submitting);
const blocked = computed(() => recovery.state.blocked);
const blockedMessage = computed(() => recovery.state.message);

const canPost = computed(() => {
    return auth.isAuthenticated &&
        [
            USER_ROLE.ADMIN,
            USER_ROLE.FINANCE
        ].includes(auth.user?.role);
});

const formLocked = computed(() => {
    return (
        blocked.value ||
        submitting.value ||
        preview.value !== null ||
        pendingAttempt.value !== null
    );
});

const selectedAccount = computed(() => {
    return accounts.value.find(
        (account) => account.id === form.accountId
    ) ?? null;
});

const accountOptions = computed(() => accounts.value.map((account) => ({
    value: account.id,
    label: `${account.code} — ${account.name} (${account.type})`
})));

function clearErrors() {
    errorMessage.value = '';

    for (const key of Object.keys(fieldErrors)) {
        fieldErrors[key] = '';
    }
}

function restorePendingAttempt() {
    recovery.restore();
    const payload = pendingAttempt.value;
    if (!payload) return;
    form.accountId = payload.accountId;
    form.amount = String(payload.amount);
    form.transactionLocal = utcToWibLocal(payload.transactionAt);
    form.description = payload.description ?? '';
    errorMessage.value = 'Percobaan Cash In sebelumnya belum dikonfirmasi hasilnya.';
}

async function loadAccounts() {
    if (!canPost.value || formLocked.value) {
        return;
    }

    loadingAccounts.value = true;
    accountError.value = '';

    try {
        accounts.value =
            await listActiveCashInAccounts();
    } catch (error) {
        accounts.value = [];

        if (
            error instanceof ApiError &&
            error.status === 401
        ) {
            auth.invalidateSession();

            await router.replace({
                name: 'login',
                query: {
                    redirect: route.fullPath
                }
            });

            return;
        }

        accountError.value =
            error instanceof ApiError &&
            error.code === 'ACCOUNT_LIST_INCOMPLETE'
                ? 'Daftar rekening terlalu besar untuk dimuat seluruhnya.'
                : 'Gagal memuat rekening ACTIVE. Periksa API dan data rekening.';
    } finally {
        loadingAccounts.value = false;
    }
}

function reviewPosting() {
    if (
        !canPost.value ||
        formLocked.value ||
        loadingAccounts.value ||
        accountError.value
    ) {
        return;
    }

    clearErrors();

    if (!selectedAccount.value) {
        fieldErrors.accountId =
            'Pilih Physical Account ACTIVE.';
        return;
    }

    let transactionAt;

    try {
        transactionAt = wibLocalToUtcIso(
            form.transactionLocal
        );
    } catch (error) {
        fieldErrors.transactionAt = error.message;
        return;
    }

    try {
        const validated = normalizeCashInInput({
            accountId: form.accountId,
            amount: form.amount,
            transactionAt,
            description: form.description,
            idempotencyKey: PREVIEW_KEY
        });

        preview.value = toClientInput(validated);
        void scrollToConfirmation(preview.value);
    } catch (error) {
        if (error instanceof CashInValidationError) {
            if (Object.hasOwn(fieldErrors, error.field)) {
                fieldErrors[error.field] = error.message;
            } else {
                errorMessage.value = error.message;
            }

            return;
        }

        errorMessage.value =
            'Gagal memvalidasi Cash In.';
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
    if (result?.unauthorized) {
        auth.invalidateSession();
        await router.replace({ name: 'login', query: { redirect: '/cash-in' } });
    }
}

async function confirmPosting() {
    if (
        !preview.value ||
        pendingAttempt.value ||
        submitting.value ||
        blocked.value
    ) {
        return;
    }

    if (
        typeof globalThis.crypto?.randomUUID !== 'function'
    ) {
        errorMessage.value =
            'Browser tidak mendukung pembuatan UUID yang aman.';
        return;
    }

    const payload = {
        ...preview.value,
        idempotencyKey: globalThis.crypto.randomUUID()
    };

    if (!canPost.value || !recovery.prepare(payload)) return;

    preview.value = null;

    await sendAttempt();
}

async function retryPending() {
    if (
        !pendingAttempt.value ||
        blocked.value ||
        submitting.value
    ) {
        return;
    }

    // Exactly the same payload, including idempotencyKey.
    await sendAttempt();
}

onMounted(() => {
    if (!canPost.value) {
        return;
    }

    restorePendingAttempt();

    // Even with a pending attempt, account loading is
    // not needed for retries. The original payload is frozen.
    if (!pendingAttempt.value && !blocked.value) {
        void loadAccounts();
    }
});
</script>

<style scoped>
.cash-in-review { scroll-margin-top: calc(var(--navbar-height) + var(--space-4)); }
.cash-in-pilot { width: 100%; max-width: 1100px; min-width: 0; margin-inline: auto; }
/* Desktop presentation only; the posting/recovery state machine is unchanged. */
@media (min-width: 768px) {
    .cash-in-pilot { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: 0 4px 12px #0f172a0d; min-width: 0; }
    .cash-in-pilot h1 { font-size: var(--page-title-size); }
    .cash-in-pilot > div { border-radius: 8px; }
    .cash-in-panel, .cash-in-review { width: 100%; max-width: none; }
    .cash-in-panel > div:first-child, .cash-in-review > div:first-child { padding: var(--space-4) var(--space-5); }
    .cash-in-panel form { padding: var(--space-5); }
    .cash-in-panel form > :not(:last-child) { margin-block-end: 0; }
    .cash-in-panel form > * + * { margin-block-start: var(--space-4); }
    .cash-in-empty-account :deep(.app-select-trigger:not(:disabled) .app-select-value) { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .cash-in-pilot label { margin-bottom: 6px; }
    .cash-in-pilot :is(input, textarea, button), .cash-in-pilot :deep(a) { border-radius: 5px; }
    .cash-in-pilot input { height: var(--control-height); }
    .cash-in-pilot textarea { min-height: 80px; }
    .cash-in-pilot :is(input, textarea) { border-width: 1px; box-shadow: none; }
    .cash-in-pilot :is(input, textarea)::placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .cash-in-pilot :is(input, textarea):focus:not(:disabled), .cash-in-pilot :deep(.app-select-trigger:focus:not(:disabled)) { border: 2px solid var(--color-primary); outline: none; box-shadow: none; padding-inline: calc(var(--space-3) - 1px); }
    .cash-in-pilot textarea:focus:not(:disabled) { padding-block: calc(var(--space-2) - 1px); }
    .cash-in-pilot :is(input, textarea)[aria-invalid="true"] { border-color: var(--color-danger); }
    .cash-in-pilot button { min-height: 36px; }
    .cash-in-pilot button.h-10 { height: var(--control-height); }
    .cash-in-pilot :is(button, a):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .cash-in-pilot button:disabled { opacity: .5; }
    .cash-in-pilot #cash-in-amount { font-variant-numeric: tabular-nums; font-weight: 500; }
    .cash-in-panel .cash-in-allocation { border-radius: 5px; border: 0; border-left: 2px solid var(--color-control-border); padding: var(--space-3) var(--space-4); }
    .cash-in-review > .grid { padding: var(--space-5); gap: var(--space-4) var(--space-6); }
    .cash-in-review > .grid > div { min-width: 0; overflow-wrap: anywhere; }
    .cash-in-review-amount > p:last-child { font-size: var(--kpi-size); font-variant-numeric: tabular-nums; line-height: 1.3; }
    .cash-in-review > div:last-child { padding: var(--space-4) var(--space-5); gap: var(--space-2); }
    .cash-in-pilot [role="alert"] { line-height: 1.6; }
}
@media (min-width: 1024px) {
    .cash-in-panel form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4) var(--space-6); align-items: start; }
    .cash-in-panel form > * { min-width: 0; margin-block: 0; }
    .cash-in-panel form > * + * { margin-block-start: 0; }
    .cash-in-panel .cash-in-allocation, .cash-in-panel .cash-in-form-actions { grid-column: 1 / -1; }
    .cash-in-panel .cash-in-form-actions { padding-top: var(--space-4); }
}
@media (min-width: 768px) and (prefers-reduced-motion: reduce) { .cash-in-pilot .animate-spin { animation: none; } }
</style>
