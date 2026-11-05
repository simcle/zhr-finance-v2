
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

import {
    USER_ROLE,
    USER_STATUS,
    isEnumValue
} from '@zhr-finance/contracts';

import {
    apiRequest,
    ApiError
} from '../services/api.js';

function validateUser(data) {
    const user = data?.user;

    if (
        !user ||
        typeof user.id !== 'string' ||
        typeof user.email !== 'string' ||
        !isEnumValue(USER_ROLE, user.role) ||
        user.status !== USER_STATUS.ACTIVE
    ) {
        throw new ApiError(
            502,
            'INVALID_RESPONSE',
            'Data pengguna dari server tidak valid.'
        );
    }

    return {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status
    };
}

export const useAuthStore = defineStore('auth', () => {
    const user = ref(null);
    const initialized = ref(false);
    const sessionError = ref(null);

    let sessionRequest = null;

    const isAuthenticated = computed(() => {
        return user.value !== null &&
            user.value.status === USER_STATUS.ACTIVE;
    });

    const canManageAccounts = computed(() => {
        return isAuthenticated.value &&
            [
                USER_ROLE.ADMIN,
                USER_ROLE.FINANCE
            ].includes(user.value.role);
    });

    async function restoreSession() {
        if (initialized.value) {
            return isAuthenticated.value;
        }

        if (sessionRequest) {
            return sessionRequest;
        }

        sessionRequest = (async () => {
            try {
                const data = await apiRequest(
                    '/api/v1/auth/me'
                );

                user.value = validateUser(data);
                sessionError.value = null;
            } catch (error) {
                user.value = null;

                if (
                    error instanceof ApiError &&
                    error.status === 401
                ) {
                    sessionError.value = null;
                } else {
                    sessionError.value =
                        'Tidak dapat memeriksa sesi. Periksa koneksi backend.';
                }
            } finally {
                initialized.value = true;
            }

            return isAuthenticated.value;
        })();

        try {
            return await sessionRequest;
        } finally {
            sessionRequest = null;
        }
    }

    async function login({ email, password }) {
        const data = await apiRequest(
            '/api/v1/auth/login',
            {
                method: 'POST',
                body: {
                    email,
                    password
                }
            }
        );

        user.value = validateUser(data);
        initialized.value = true;
        sessionError.value = null;

        return user.value;
    }

    async function logout() {
        try {
            await apiRequest(
                '/api/v1/auth/logout',
                {
                    method: 'POST'
                }
            );
        } catch (error) {
            if (
                !(error instanceof ApiError) ||
                error.status !== 401
            ) {
                throw error;
            }
        }

        user.value = null;
        initialized.value = true;
        sessionError.value = null;
    }

    function invalidateSession() {
        user.value = null;
        initialized.value = true;
        sessionError.value = null;
    }

    return {
        user,
        initialized,
        sessionError,
        isAuthenticated,
        canManageAccounts,
        restoreSession,
        login,
        logout,
        invalidateSession
    };
});
