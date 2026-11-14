import { ApiError } from './api.js';
import { canReadAllocationSettings } from './allocation-settings-access.js';
import { allocationSettingsCheckpoint } from './allocation-settings.js';

export function initialAllocationSettingsState() {
    return { loading: false, accessDenied: false, hierarchy: null, active: null, versions: null,
        errors: {}, detail: null, detailLoading: false, detailError: '', selectedVersion: null };
}

export function createAllocationSettingsWorkspace({ state, auth, router, reader }) {
    let generation = 0, selection = 0, disposed = false;
    const contexts = new Set();
    const allowed = () => !disposed && canReadAllocationSettings(auth) && Number.isSafeInteger(auth.sessionEpoch);
    const sameSession = context => auth.isAuthenticated && auth.sessionEpoch === context.epoch;
    function cancel() { for (const context of contexts) context.controller.abort(); }
    function clear() {
        state.hierarchy = null; state.active = null; state.versions = null;
        state.detail = null; state.selectedVersion = null; state.detailError = ''; state.detailLoading = false;
    }
    function contextFor(run, selected) {
        const controller = new AbortController();
        const context = { controller, signal: controller.signal, epoch: auth.sessionEpoch,
            isCurrent: () => run === generation && (selected === undefined || selected === selection) &&
                allowed() && sameSession(context) && !state.accessDenied };
        contexts.add(context);
        return context;
    }
    function visible(context) { return !context.signal.aborted && context.isCurrent(); }
    function block() {
        generation++; selection++; cancel(); clear(); state.errors = {}; state.loading = false; state.accessDenied = true;
    }
    async function unauthorized(error, context) {
        // Auth lifecycle is independent of UI generation/cancellation/disposal.
        // A late 401 can invalidate only the session that dispatched its request.
        if (!(error instanceof ApiError && error.status === 401)) return false;
        if (sameSession(context)) {
            if (!disposed) block();
            auth.invalidateSession();
            try { await router.replace({ name: 'login', query: { redirect: '/allocation-settings' } }); }
            catch { /* Invalidation persists even if navigation fails. */ }
        }
        return true;
    }
    const message = error => error instanceof ApiError
        ? `${error.message} (${error.code})` : 'Data tidak dapat dimuat. Periksa koneksi dan coba Refresh.';
    async function refresh() {
        cancel();
        const run = ++generation; selection++;
        clear(); state.errors = {}; state.loading = false; state.accessDenied = !allowed();
        if (!allowed()) return;
        const context = contextFor(run);
        state.loading = true;
        try {
            await Promise.all(['hierarchy', 'active', 'versions'].map(async section => {
                try {
                    allocationSettingsCheckpoint(context);
                    const value = section === 'versions' ? await reader.versions({}, context) : await reader[section](context);
                    if (visible(context)) state[section] = value;
                } catch (error) {
                    if (await unauthorized(error, context) || !visible(context) || error?.name === 'AbortError') return;
                    if (error instanceof ApiError && error.status === 403) block();
                    else state.errors[section] = message(error);
                }
            }));
        } finally {
            contexts.delete(context);
            if (run === generation && !disposed) state.loading = false;
        }
    }
    async function inspect(version) {
        if (!allowed() || state.accessDenied || state.loading || !state.versions?.some(policy => policy.version === version)) return;
        cancel();
        const run = generation, selected = ++selection, context = contextFor(run, selected);
        state.selectedVersion = version; state.detail = null; state.detailError = ''; state.detailLoading = true;
        try {
            allocationSettingsCheckpoint(context);
            const detail = await reader.version(version, context);
            if (visible(context)) state.detail = detail;
        } catch (error) {
            if (await unauthorized(error, context) || !visible(context) || error?.name === 'AbortError') return;
            if (error instanceof ApiError && error.status === 403) block();
            else state.detailError = message(error);
        } finally {
            contexts.delete(context);
            if (run === generation && selected === selection && !disposed) state.detailLoading = false;
        }
    }
    return { refresh, inspect,
        sessionChanged() { if (!disposed) block(); },
        dispose() { disposed = true; generation++; selection++; cancel(); }
    };
}
