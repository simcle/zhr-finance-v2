
<template>
    <div class="flex min-h-screen items-center justify-center bg-slate-100 px-5 py-10">
        <div class="w-full max-w-[420px]">
            <div class="mb-7 text-center">
                <div class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-sm bg-slate-900 text-white">
                    <Landmark :size="24" />
                </div>

                <h1 class="text-[24px] font-semibold tracking-tight text-slate-900">
                    ZHR Finance
                </h1>

                <p class="mt-1 text-sm text-slate-500">
                    Financial Management V2
                </p>
            </div>

            <div class="rounded-sm border border-slate-200 bg-white p-7 shadow-sm">
                <div class="mb-6">
                    <h2 class="text-[18px] font-semibold text-slate-900">
                        Sign in
                    </h2>

                    <p class="mt-1 text-sm text-slate-500">
                        Masuk menggunakan akun yang telah terdaftar.
                    </p>
                </div>

                <div
                    v-if="errorMessage || auth.sessionError"
                    role="alert"
                    class="mb-5 rounded-sm border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700"
                >
                    {{ errorMessage || auth.sessionError }}
                </div>

                <form
                    class="space-y-5"
                    @submit.prevent="handleLogin"
                >
                    <div>
                        <label
                            for="login-email"
                            class="mb-2 block text-sm font-medium text-slate-700"
                        >
                            Email
                        </label>

                        <input
                            id="login-email"
                            v-model.trim="email"
                            type="email"
                            name="email"
                            autocomplete="username"
                            required
                            class="h-10 w-full rounded-sm border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                            placeholder="email@perusahaan.com"
                        />
                    </div>

                    <div>
                        <label
                            for="login-password"
                            class="mb-2 block text-sm font-medium text-slate-700"
                        >
                            Password
                        </label>

                        <input
                            id="login-password"
                            v-model="password"
                            type="password"
                            name="password"
                            autocomplete="current-password"
                            required
                            class="h-10 w-full rounded-sm border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                            placeholder="Masukkan password"
                        />
                    </div>

                    <button
                        type="submit"
                        :disabled="submitting"
                        :aria-busy="submitting"
                        class="flex h-10 w-full items-center justify-center gap-2 rounded-sm bg-slate-900 px-4 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        <LoaderCircle
                            v-if="submitting"
                            :size="17"
                            class="animate-spin"
                        />

                        {{ submitting ? 'Memverifikasi...' : 'Sign in' }}
                    </button>
                </form>
            </div>

            <p class="mt-5 text-center text-xs text-slate-500">
                ZHR Finance V2 · Authorized access only
            </p>
        </div>
    </div>
</template>

<script setup>
import { ref } from 'vue';
import {
    useRoute,
    useRouter
} from 'vue-router';

import {
    Landmark,
    LoaderCircle
} from 'lucide-vue-next';

import {
    useAuthStore
} from '../stores/auth.js';

import {
    ApiError
} from '../services/api.js';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

const email = ref('');
const password = ref('');
const submitting = ref(false);
const errorMessage = ref('');

function safeRedirect(value) {
    if (
        typeof value !== 'string' ||
        !value.startsWith('/') ||
        value.startsWith('//') ||
        value.includes('\\') ||
        value.startsWith('/login')
    ) {
        return '/';
    }

    return value;
}

async function handleLogin() {
    if (submitting.value) {
        return;
    }

    submitting.value = true;
    errorMessage.value = '';

    try {
        await auth.login({
            email: email.value,
            password: password.value
        });

        password.value = '';

        await router.replace(
            safeRedirect(route.query.redirect)
        );
    } catch (error) {
        if (
            error instanceof ApiError &&
            error.status === 401
        ) {
            errorMessage.value =
                'Email atau password tidak sesuai.';
        } else if (
            error instanceof ApiError &&
            error.status === 429
        ) {
            errorMessage.value =
                'Terlalu banyak percobaan login. Coba kembali nanti.';
        } else {
            errorMessage.value =
                'Login gagal. Periksa koneksi backend dan coba kembali.';
        }
    } finally {
        submitting.value = false;
    }
}
</script>
