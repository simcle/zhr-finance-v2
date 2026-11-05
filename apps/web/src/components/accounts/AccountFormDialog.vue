
<template>
    <Dialog
        :open="open"
        class="relative z-50"
        @close="requestClose"
    >
        <div
            class="fixed inset-0 bg-slate-950/50"
            aria-hidden="true"
        ></div>

        <div class="fixed inset-0 overflow-y-auto">
            <div class="flex min-h-full items-center justify-center p-4 sm:p-6">
                <DialogPanel
                    class="w-full max-w-[520px] rounded-sm border border-slate-200 bg-white shadow-xl"
                >
                    <form
                        novalidate
                        @submit.prevent="handleSubmit"
                    >
                        <!-- Header -->
                        <div class="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
                            <div>
                                <DialogTitle
                                    class="text-lg font-semibold text-slate-900"
                                >
                                    {{ isCreate ? 'Add Physical Account' : 'Edit Physical Account' }}
                                </DialogTitle>

                                <DialogDescription
                                    class="mt-1 text-sm text-slate-500"
                                >
                                    {{
                                        isCreate
                                            ? 'Tambahkan rekening atau kanal keuangan baru.'
                                            : 'Perbarui nama dan deskripsi akun.'
                                    }}
                                </DialogDescription>
                            </div>

                            <button
                                type="button"
                                aria-label="Tutup dialog"
                                :disabled="submitting"
                                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                                @click="requestClose"
                            >
                                <X :size="18" />
                            </button>
                        </div>

                        <!-- Form -->
                        <div class="max-h-[70vh] space-y-5 overflow-y-auto px-6 py-5">
                            <div
                                v-if="errorMessage"
                                role="alert"
                                class="rounded-sm border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700"
                            >
                                {{ errorMessage }}
                            </div>

                            <!-- CREATE: Account Code -->
                            <div v-if="isCreate">
                                <label
                                    for="form-account-code"
                                    class="mb-2 block text-xs font-medium text-slate-700"
                                >
                                    Account Code
                                    <span class="text-red-600">*</span>
                                </label>

                                <input
                                    id="form-account-code"
                                    v-model="form.code"
                                    type="text"
                                    autocomplete="off"
                                    maxlength="32"
                                    :disabled="submitting"
                                    :aria-invalid="!!fieldErrors.code"
                                    placeholder="Contoh: BANK-001"
                                    class="h-10 w-full rounded-sm border bg-white px-3 font-mono text-sm text-slate-800 outline-none focus:ring-1 disabled:bg-slate-50"
                                    :class="
                                        fieldErrors.code
                                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                            : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600'
                                    "
                                    @input="form.code = form.code.toUpperCase()"
                                />

                                <p class="mt-1 text-xs text-slate-500">
                                    Unik, 3–32 karakter. Kode tidak dapat diubah setelah dibuat.
                                </p>

                                <p
                                    v-if="fieldErrors.code"
                                    role="alert"
                                    class="mt-1 text-xs text-red-600"
                                >
                                    {{ fieldErrors.code }}
                                </p>
                            </div>

                            <!-- CREATE: Account Type -->
                            <div v-if="isCreate">
                                <AppSelect
                                    v-model="form.type"
                                    label="Account Type"
                                    :options="typeOptions"
                                    :disabled="submitting"
                                />

                                <p
                                    v-if="fieldErrors.type"
                                    role="alert"
                                    class="mt-1 text-xs text-red-600"
                                >
                                    {{ fieldErrors.type }}
                                </p>
                            </div>

                            <!-- EDIT: Immutable identity -->
                            <div
                                v-if="!isCreate && account"
                                class="grid grid-cols-2 gap-4 rounded-sm border border-slate-200 bg-slate-50 p-4"
                            >
                                <div>
                                    <div class="text-xs text-slate-500">
                                        Account Code
                                    </div>

                                    <div class="mt-1 font-mono text-sm font-semibold text-slate-800">
                                        {{ account.code }}
                                    </div>
                                </div>

                                <div>
                                    <div class="text-xs text-slate-500">
                                        Account Type
                                    </div>

                                    <div class="mt-1 text-sm font-semibold text-slate-800">
                                        {{ account.type }}
                                    </div>
                                </div>
                            </div>

                            <!-- Account Name -->
                            <div>
                                <label
                                    for="form-account-name"
                                    class="mb-2 block text-xs font-medium text-slate-700"
                                >
                                    Account Name
                                    <span class="text-red-600">*</span>
                                </label>

                                <input
                                    id="form-account-name"
                                    v-model="form.name"
                                    type="text"
                                    maxlength="120"
                                    :disabled="submitting"
                                    :aria-invalid="!!fieldErrors.name"
                                    placeholder="Masukkan nama akun"
                                    class="h-10 w-full rounded-sm border bg-white px-3 text-sm text-slate-800 outline-none focus:ring-1 disabled:bg-slate-50"
                                    :class="
                                        fieldErrors.name
                                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                            : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600'
                                    "
                                />

                                <p
                                    v-if="fieldErrors.name"
                                    role="alert"
                                    class="mt-1 text-xs text-red-600"
                                >
                                    {{ fieldErrors.name }}
                                </p>
                            </div>

                            <!-- Description -->
                            <div>
                                <label
                                    for="form-account-description"
                                    class="mb-2 block text-xs font-medium text-slate-700"
                                >
                                    Description
                                    <span class="font-normal text-slate-400">
                                        (Optional)
                                    </span>
                                </label>

                                <textarea
                                    id="form-account-description"
                                    v-model="form.description"
                                    rows="3"
                                    maxlength="500"
                                    :disabled="submitting"
                                    :aria-invalid="!!fieldErrors.description"
                                    placeholder="Keterangan tambahan akun"
                                    class="w-full resize-y rounded-sm border bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:ring-1 disabled:bg-slate-50"
                                    :class="
                                        fieldErrors.description
                                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500'
                                            : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600'
                                    "
                                ></textarea>

                                <div class="mt-1 flex justify-between text-xs text-slate-500">
                                    <span>
                                        {{ fieldErrors.description || 'Maksimal 500 karakter.' }}
                                    </span>

                                    <span>
                                        {{ form.description.length }}/500
                                    </span>
                                </div>
                            </div>

                            <div
                                v-if="isCreate"
                                class="rounded-sm border border-blue-100 bg-blue-50 px-3 py-3 text-xs leading-5 text-blue-800"
                            >
                                Akun baru otomatis berstatus ACTIVE. Tidak tersedia pengisian saldo awal; saldo dikelola melalui transaksi dan ledger.
                            </div>
                        </div>

                        <!-- Actions -->
                        <div class="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
                            <button
                                type="button"
                                :disabled="submitting"
                                class="h-10 rounded-sm border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                @click="requestClose"
                            >
                                Cancel
                            </button>

                            <button
                                type="submit"
                                :disabled="submitting || isUnchanged"
                                :aria-busy="submitting"
                                class="flex h-10 items-center gap-2 rounded-sm bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <LoaderCircle
                                    v-if="submitting"
                                    :size="16"
                                    class="animate-spin"
                                />

                                {{
                                    submitting
                                        ? 'Menyimpan...'
                                        : isCreate
                                            ? 'Create Account'
                                            : 'Save Changes'
                                }}
                            </button>
                        </div>
                    </form>
                </DialogPanel>
            </div>
        </div>
    </Dialog>
</template>

<script setup>
import {
    computed,
    reactive,
    ref,
    watch
} from 'vue';

import {
    Dialog,
    DialogPanel,
    DialogTitle,
    DialogDescription
} from '@headlessui/vue';

import {
    LoaderCircle,
    X
} from 'lucide-vue-next';

import {
    ACCOUNT_TYPE
} from '@zhr-finance/contracts';

import AppSelect from '../ui/AppSelect.vue';

import {
    ApiError
} from '../../services/api.js';

import {
    AccountFormValidationError,
    normalizeCreateAccountInput,
    normalizeEditAccountInput,
    createPhysicalAccount,
    updatePhysicalAccount
} from '../../services/account-mutations.js';

const props = defineProps({
    open: {
        type: Boolean,
        required: true
    },
    mode: {
        type: String,
        default: 'create',
        validator: (value) => [
            'create',
            'edit'
        ].includes(value)
    },
    account: {
        type: Object,
        default: null
    }
});

const emit = defineEmits([
    'close',
    'saved',
    'session-expired'
]);

const typeOptions = Object.values(ACCOUNT_TYPE).map(
    (value) => ({
        value,
        label: value
    })
);

const form = reactive({
    code: '',
    type: '',
    name: '',
    description: ''
});

const fieldErrors = reactive({
    code: '',
    type: '',
    name: '',
    description: ''
});

const submitting = ref(false);
const errorMessage = ref('');

const isCreate = computed(
    () => props.mode === 'create'
);

const isUnchanged = computed(() => {
    if (isCreate.value || !props.account) {
        return false;
    }

    return (
        form.name.trim() === props.account.name &&
        (form.description.trim() || null) ===
            (props.account.description || null)
    );
});

function clearErrors() {
    errorMessage.value = '';

    for (const key of Object.keys(fieldErrors)) {
        fieldErrors[key] = '';
    }
}

function resetForm() {
    clearErrors();

    form.code = isCreate.value
        ? ''
        : (props.account?.code || '');

    form.type = isCreate.value
        ? ''
        : (props.account?.type || '');

    form.name = isCreate.value
        ? ''
        : (props.account?.name || '');

    form.description = isCreate.value
        ? ''
        : (props.account?.description || '');
}

watch(
    () => [
        props.open,
        props.mode,
        props.account
    ],
    () => {
        if (props.open) {
            resetForm();
        }
    },
    {
        immediate: true
    }
);

function requestClose() {
    if (!submitting.value) {
        emit('close');
    }
}

async function handleSubmit() {
    if (
        !props.open ||
        submitting.value ||
        isUnchanged.value
    ) {
        return;
    }

    clearErrors();

    let payload;

    try {
        if (isCreate.value) {
            payload = normalizeCreateAccountInput({
                code: form.code,
                type: form.type,
                name: form.name,
                description: form.description
            });
        } else {
            payload = normalizeEditAccountInput({
                name: form.name,
                description: form.description
            });
        }
    } catch (error) {
        if (error instanceof AccountFormValidationError) {
            if (Object.hasOwn(fieldErrors, error.field)) {
                fieldErrors[error.field] = error.message;
            } else {
                errorMessage.value = error.message;
            }

            return;
        }

        throw error;
    }

    submitting.value = true;

    try {
        const savedAccount = isCreate.value
            ? await createPhysicalAccount(payload)
            : await updatePhysicalAccount(
                props.account?.id,
                payload
            );

        emit('saved', {
            action: isCreate.value
                ? 'created'
                : 'updated',
            account: savedAccount
        });
    } catch (error) {
        if (
            error instanceof ApiError &&
            error.status === 401
        ) {
            emit('session-expired');
            return;
        }

        if (
            error instanceof ApiError &&
            error.status === 409
        ) {
            if (isCreate.value) {
                fieldErrors.code =
                    'Kode akun sudah digunakan. Gunakan kode lain.';
            } else {
                errorMessage.value =
                    'Akun mengalami konflik perubahan. Tutup dialog, muat ulang daftar, lalu coba kembali.';
            }

            return;
        }

        if (
            error instanceof ApiError &&
            error.status === 403
        ) {
            errorMessage.value =
                'Anda tidak memiliki izin untuk mengubah akun.';
            return;
        }

        if (
            error instanceof ApiError &&
            error.status === 400
        ) {
            errorMessage.value =
                'Data ditolak oleh server. Periksa kembali isian form.';
            return;
        }

        errorMessage.value =
            'Penyimpanan gagal. Periksa koneksi backend dan coba lagi.';
    } finally {
        submitting.value = false;
    }
}
</script>
