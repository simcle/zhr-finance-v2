
import {
    useAuthStore
} from '../stores/auth.js';

export function installAuthGuard(router, pinia) {
    router.beforeEach(async (to) => {
        const auth = useAuthStore(pinia);

        await auth.restoreSession();

        if (
            to.meta.requiresAuth &&
            !auth.isAuthenticated
        ) {
            return {
                name: 'login',
                query: {
                    redirect: to.fullPath
                }
            };
        }

        if (
            to.name === 'login' &&
            auth.isAuthenticated
        ) {
            return {
                name: 'overview'
            };
        }
    });
}
