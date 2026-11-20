export async function reallocationGuard(auth, to) {
    await auth.restoreSession();
    if (!auth.isAuthenticated) return { name: 'login', query: { redirect: to.fullPath } };
    return ['ADMIN', 'FINANCE'].includes(auth.user?.role) ? true : { name: 'overview' };
}
