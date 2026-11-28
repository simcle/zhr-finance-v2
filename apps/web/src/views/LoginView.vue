
<template>
    <div class="login-page flex min-h-screen items-center justify-center bg-slate-100 px-5 py-10">
        <div class="login-container w-full max-w-[420px]">
            <div class="login-identity mb-7 text-center">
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

            <div class="login-card rounded-sm border border-slate-200 bg-white p-7 shadow-sm">
                <div class="login-card-heading mb-6">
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

            <p class="login-footer mt-5 text-center text-xs text-slate-500">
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

<style scoped>
@media (min-width: 1024px) {
    .login-page { background: var(--color-canvas); padding: var(--space-6); }
    .login-container { max-width: 440px; min-width: 0; }
    .login-identity { margin-bottom: var(--space-5); }
    .login-identity > div { width: 40px; height: 40px; margin-bottom: var(--space-3); border-radius: 5px; }
    .login-identity h1 { font-size: var(--page-title-size); line-height: 1.3; }
    .login-identity p { font-size: var(--secondary-size); }
    .login-card { padding: var(--space-6); border-radius: 8px; border-color: var(--color-border); box-shadow: 0 2px 8px #0f172a05; }
    .login-card-heading { margin-bottom: var(--space-5); }
    .login-card-heading h2 { font-size: 18px; line-height: 1.4; }
    .login-card-heading p { font-size: var(--secondary-size); line-height: 1.6; }
    .login-card form { display: flex; flex-direction: column; gap: var(--space-4); }
    .login-card form > * { margin-block: 0; }
    .login-card label { margin-bottom: 6px; font-size: var(--label-size); color: var(--color-text-secondary); }
    .login-card input { height: var(--control-height); border: 1px solid var(--color-control-border); border-radius: 5px; padding-inline: var(--space-3); font-size: var(--body-size); box-shadow: none; transition: border-color .15s; }
    .login-card input::placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
    .login-card input:focus { border: 2px solid var(--color-primary); padding-inline: calc(var(--space-3) - 1px); outline: none; box-shadow: none; }
    .login-card button { height: var(--control-height); border-radius: 5px; font-size: var(--body-size); }
    .login-card button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .login-card button:disabled { cursor: not-allowed; opacity: .6; }
    .login-card [role="alert"] { border-radius: 5px; padding: var(--space-3); margin-bottom: var(--space-4); font-size: var(--secondary-size); line-height: 1.6; overflow-wrap: anywhere; }
    .login-footer { margin-top: var(--space-4); font-size: var(--label-size); }
}
@media (min-width: 1024px) and (prefers-reduced-motion: reduce) {
    .login-card input { transition: none; }
    .login-card .animate-spin { animation: none; }
}
</style>
