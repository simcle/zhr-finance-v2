
<template>
    <section class="space-y-5">
        <!-- Page heading -->
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="text-[22px] font-semibold tracking-tight text-slate-900">
                    Physical Accounts
                </h1>

                <p class="mt-1 text-sm text-slate-500">
                    Kelola referensi rekening kas, bank, dan marketplace.
                </p>
            </div>

            <button
                v-if="auth.canManageAccounts"
                type="button"
                class="flex h-10 items-center gap-2 rounded-sm bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800"
                @click="openCreateDialog"
            >
                <Plus :size="16" />
                Add Account
            </button>

            <span
                v-else
                class="rounded-sm border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-500"
            >
                Read-only
            </span>
        </div>

        <!-- Filters -->
        <div class="rounded-sm border border-slate-200 bg-white p-4">
            <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-[240px_240px_1fr]">
                <div>
                    <label
                        for="account-type-filter"
                        class="mb-2 block text-xs font-medium text-slate-600"
                    >
                        Account Type
                    </label>
                        <AppSelect
                            :model-value="typeFilter"
                            label="Account Type"
                            :options="accountTypeOptions"
                            @update:model-value="setTypeFilter"
                        />
                </div>

                <div>
                    <label
                        for="account-status-filter"
                        class="mb-2 block text-xs font-medium text-slate-600"
                    >
                        Status
                    </label>
                    <AppSelect
                        :model-value="statusFilter"
                        label="Status"
                        :options="accountStatusOptions"
                        @update:model-value="setStatusFilter"
                    />
                </div>

                <div class="flex items-end justify-start lg:justify-end">
                    <button
                        type="button"
                        :disabled="loading"
                        class="flex h-10 items-center gap-2 rounded-sm border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        @click="reload"
                    >
                        <RefreshCw :size="15" />
                        Refresh
                    </button>
                </div>
            </div>
        </div>

        <div
            v-if="successMessage"
            role="status"
            class="flex items-center justify-between gap-3 rounded-sm border border-slate-200 bg-white px-4 py-3"
        >
            <div class="flex items-center gap-2 text-sm text-slate-700">
                <CheckCircle2
                    :size="17"
                    class="text-emerald-600"
                />
                <span>{{ successMessage }}</span>
            </div>

            <button
                type="button"
                aria-label="Tutup notifikasi"
                class="text-xs text-slate-500 hover:text-slate-800"
                @click="successMessage = ''"
            >
                Tutup
            </button>
        </div>

        <!-- API error -->

        <div
            v-if="errorMessage"
            role="alert"
            class="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-red-200 bg-red-50 px-4 py-3"
        >
            <div class="flex items-center gap-2 text-sm text-red-700">
                <AlertCircle :size="17" />
                <span>{{ errorMessage }}</span>
            </div>

            <button
                type="button"
                class="rounded-sm border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                @click="reload"
            >
                Coba lagi
            </button>
        </div>

        <!-- Accounts table -->
        <div class="overflow-hidden rounded-sm border border-slate-200 bg-white">
            <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                    <h2 class="text-sm font-semibold text-slate-800">
                        Account Directory
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        {{ loading ? 'Memuat data...' : `${items.length} akun pada halaman ini` }}
                    </p>
                </div>
            </div>

            <div class="overflow-x-auto" :aria-busy="loading">
                <table class="w-full min-w-[760px] border-collapse text-left">
                    <thead class="bg-slate-50">
                        <tr class="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            <th class="px-5 py-3">Account Code</th>
                            <th class="px-5 py-3">Account Name</th>
                            <th class="px-5 py-3">Type</th>
                            <th class="px-5 py-3">Status</th>
                            <th class="px-5 py-3">Last Updated</th>
                            <th
                                v-if="auth.canManageAccounts"
                                class="px-5 py-3 text-right"
                            >
                                Actions
                            </th>
                        </tr>
                    </thead>

                    <tbody class="divide-y divide-slate-100">
                        <tr v-if="loading">
                            <td
                                :colspan="auth.canManageAccounts ? 6 : 5"
                                class="px-5 py-16 text-center"
                            >
                                <div class="flex items-center justify-center gap-2 text-sm text-slate-500">
                                    <LoaderCircle
                                        :size="18"
                                        class="animate-spin"
                                    />
                                    Mengambil data akun...
                                </div>
                            </td>
                        </tr>

                        <tr v-else-if="errorMessage">
                            <td
                                :colspan="auth.canManageAccounts ? 6 : 5"
                                class="px-5 py-12 text-center text-sm text-slate-500"
                            >
                                Data tidak dapat ditampilkan.
                            </td>
                        </tr>

                        <tr v-else-if="items.length === 0">
                            <td
                                :colspan="auth.canManageAccounts ? 6 : 5"
                                class="px-5 py-16 text-center"
                            >
                                <div class="flex flex-col items-center gap-3">
                                    <SearchX
                                        :size="28"
                                        class="text-slate-400"
                                    />

                                    <div>
                                        <div class="text-sm font-medium text-slate-700">
                                            Belum ada akun
                                        </div>

                                        <div class="mt-1 text-xs text-slate-500">
                                            Tidak ada akun yang sesuai dengan filter.
                                        </div>
                                    </div>
                                </div>
                            </td>
                        </tr>

                        <template v-else>
                            <tr
                                v-for="account in items"
                                :key="account.id"
                                class="hover:bg-slate-50"
                            >
                                <td class="px-5 py-4">
                                    <span class="font-mono text-xs font-semibold text-slate-800">
                                        {{ account.code }}
                                    </span>
                                </td>

                                <td class="px-5 py-4">
                                    <div class="text-sm font-medium text-slate-800">
                                        {{ account.name }}
                                    </div>

                                    <div
                                        v-if="account.description"
                                        class="mt-1 max-w-[280px] truncate text-xs text-slate-500"
                                        :title="account.description"
                                    >
                                        {{ account.description }}
                                    </div>
                                </td>

                                <td class="px-5 py-4">
                                    <span class="text-xs font-medium text-slate-600">
                                        {{ account.type }}
                                    </span>
                                </td>

                                <td class="px-5 py-4">
                                    <span
                                        class="inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                        :class="
                                            account.status === 'ACTIVE'
                                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                : 'border-slate-200 bg-slate-100 text-slate-600'
                                        "
                                    >
                                        {{ account.status }}
                                    </span>
                                </td>

                                <td class="px-5 py-4 text-xs text-slate-500">
                                    {{ formatDate(account.updatedAt) }}
                                </td>
                                <td
                                    v-if="auth.canManageAccounts"
                                    class="px-5 py-4 text-right"
                                >
                                    <button
                                        type="button"
                                        class="inline-flex h-8 items-center gap-2 rounded-sm border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                        @click="openEditDialog(account)"
                                    >
                                        <Pencil :size="13" />
                                        Edit
                                    </button>
                                </td>
                            </tr>
                        </template>
                    </tbody>
                </table>
            </div>

            <!-- Pagination -->
            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
                <div class="text-xs text-slate-500">
                    Page {{ page + 1 }}
                    · {{ ACCOUNT_PAGE_SIZE }} akun per halaman
                </div>

                <div class="flex items-center gap-2">
                    <button
                        type="button"
                        :disabled="loading || page === 0"
                        class="flex h-9 items-center gap-1 rounded-sm border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        @click="previousPage"
                    >
                        <ChevronLeft :size="15" />
                        Previous
                    </button>

                    <button
                        type="button"
                        :disabled="loading || !hasNext"
                        class="flex h-9 items-center gap-1 rounded-sm border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        @click="nextPage"
                    >
                        Next
                        <ChevronRight :size="15" />
                    </button>
                </div>
            </div>
        </div>
    </section>
    <AccountFormDialog
        :open="dialogOpen"
        :mode="dialogMode"
        :account="editingAccount"
        @close="closeAccountDialog"
        @saved="handleAccountSaved"
        @session-expired="handleAccountSessionExpired"
    />
</template>

<script setup>
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import {
    ACCOUNT_TYPE,
    ACCOUNT_STATUS
} from '@zhr-finance/contracts';

import {
    RefreshCw,
    AlertCircle,
    LoaderCircle,
    SearchX,
    ChevronLeft,
    ChevronRight,
    Plus,
    Pencil,
    CheckCircle2
} from 'lucide-vue-next';

import {
    useAuthStore
} from '../stores/auth.js';

import {
    ApiError
} from '../services/api.js';

import {
    listPhysicalAccounts,
    ACCOUNT_PAGE_SIZE
} from '../services/accounts.js';

import AppSelect from '../components/ui/AppSelect.vue';
import AccountFormDialog from '../components/accounts/AccountFormDialog.vue';

const router = useRouter();
const auth = useAuthStore();

const accountTypeOptions = [
    {
        value: 'ALL',
        label: 'All Types'
    },
    ...Object.values(ACCOUNT_TYPE).map((value) => ({
        value,
        label: value
    }))
];

const accountStatusOptions = [
    {
        value: 'ALL',
        label: 'All Statuses'
    },
    ...Object.values(ACCOUNT_STATUS).map((value) => ({
        value,
        label: value
    }))
];

const typeFilter = ref('ALL');
const statusFilter = ref('ALL');
const page = ref(0);
const reloadKey = ref(0);

const items = ref([]);
const hasNext = ref(false);
const loading = ref(false);
const errorMessage = ref('');


const dialogOpen = ref(false);
const dialogMode = ref('create');
const editingAccount = ref(null);
const successMessage = ref('');

function openCreateDialog() {
    successMessage.value = '';
    editingAccount.value = null;
    dialogMode.value = 'create';
    dialogOpen.value = true;
}

function openEditDialog(account) {
    successMessage.value = '';
    editingAccount.value = account;
    dialogMode.value = 'edit';
    dialogOpen.value = true;
}

function closeAccountDialog() {
    dialogOpen.value = false;
    editingAccount.value = null;
}

function handleAccountSaved({ action, account }) {
    closeAccountDialog();

    successMessage.value =
        action === 'created'
            ? `Akun ${account.code} berhasil dibuat.`
            : `Akun ${account.code} berhasil diperbarui.`;

    if (action === 'created') {
        typeFilter.value = 'ALL';
        statusFilter.value = 'ALL';
        page.value = 0;
    }

    reloadKey.value += 1;
}

async function handleAccountSessionExpired() {
    closeAccountDialog();

    auth.invalidateSession();

    await router.replace({
        name: 'login',
        query: {
            redirect: '/accounts'
        }
    });
}


const dateFormatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
});

function formatDate(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return '—';
    }

    return dateFormatter.format(date);
}

function setTypeFilter(value) {
    if (typeFilter.value === value) {
        return;
    }

    typeFilter.value = value;
    page.value = 0;
}

function setStatusFilter(value) {
    if (statusFilter.value === value) {
        return;
    }

    statusFilter.value = value;
    page.value = 0;
}

function reload() {
    reloadKey.value += 1;
}

function previousPage() {
    if (!loading.value && page.value > 0) {
        page.value -= 1;
    }
}

function nextPage() {
    if (!loading.value && hasNext.value) {
        page.value += 1;
    }
}

watch(
    [typeFilter, statusFilter, page, reloadKey],
    async (_values, _previous, onCleanup) => {
        let current = true;

        onCleanup(() => {
            current = false;
        });

        loading.value = true;
        errorMessage.value = '';
        items.value = [];
        hasNext.value = false;

        try {
            const result = await listPhysicalAccounts({
                type: typeFilter.value,
                status: statusFilter.value,
                page: page.value
            });

            if (!current) {
                return;
            }

            items.value = result.items;
            hasNext.value = result.hasNext;
        } catch (error) {
            if (!current) {
                return;
            }

            if (
                error instanceof ApiError &&
                error.status === 401
            ) {
                auth.invalidateSession();

                await router.replace({
                    name: 'login',
                    query: {
                        redirect: '/accounts'
                    }
                });

                return;
            }

            if (
                error instanceof ApiError &&
                error.status === 403
            ) {
                errorMessage.value =
                    'Akun Anda tidak memiliki izin untuk membaca daftar rekening.';
            } else {
                errorMessage.value =
                    'Gagal mengambil daftar akun. Periksa koneksi backend.';
            }
        } finally {
            if (current) {
                loading.value = false;
            }
        }
    },
    {
        immediate: true
    }
);
</script>
