export function canReadAllocationSettings(auth) {
    return auth.isAuthenticated === true && ['ADMIN', 'FINANCE'].includes(auth.user?.role);
}

export async function allocationSettingsGuard(auth, to) {
    await auth.restoreSession();
    if (!auth.isAuthenticated) return { name: 'login', query: { redirect: to.fullPath } };
    return canReadAllocationSettings(auth) ? true : { name: 'overview' };
}
