import { ApiError } from './api.js';
import { canAdministerHierarchy, eligibleHierarchyParents, validateHierarchyAttempt } from './allocation-hierarchy-admin.js';
export const initialHierarchyEditor = () => ({ mode: '', nodeId: null, name: '', description: '', nodeKind: 'GROUP', parentId: '',
    phase: 'idle', busy: false, errors: {}, message: '', attempt: null, revision: null, nodeVersion: null });
export function createHierarchyEditor({ state, auth, router, hierarchy, refresh, post, storage, uuid = () => crypto.randomUUID() }) {
    let disposed = false, busy = false; const actor = auth.user?.id, epoch = auth.sessionEpoch;
    const same = () => auth.isAuthenticated && auth.user?.id === actor && auth.sessionEpoch === epoch;
    const allowed = () => !disposed && same() && canAdministerHierarchy(auth);
    const key = typeof actor === 'string' && /^[a-f0-9]{24}$/.test(actor) ? `zhr:hierarchy-admin:v1:${actor}` : null;
    const copy = v => JSON.parse(JSON.stringify(v));
    function save(status) { if (!key) throw new Error('Invalid identity'); storage.setItem(key, JSON.stringify({ status, attempt: state.attempt })); }
    function clear() { if (!key) throw new Error('Invalid identity'); storage.removeItem(key); }
    function blocked() { state.phase = 'blocked'; state.message = 'Pemulihan tidak aman: penyimpanan gagal atau data operasi rusak. Jangan kirim operasi baru; lakukan rekonsiliasi dengan administrator.'; }
    function populate(a) { const b = a.body; state.mode = a.operation === 'CREATE_NODE' ? 'create' : 'edit'; state.nodeId = a.allocationId;
        state.name = b.input?.name ?? b.changes?.name ?? ''; state.description = b.input?.description ?? b.changes?.description ?? '';
        state.nodeKind = b.input?.nodeKind ?? 'GROUP'; state.parentId = b.input?.parentId ?? ''; state.revision = b.expectedHierarchyRevision; state.nodeVersion = b.expectedNodeVersion ?? null; }
    function restore() {
        if (!allowed() || !key) return;
        try { const raw = storage.getItem(key); if (!raw) return; const saved = JSON.parse(raw);
            if (!['pending', 'confirmed'].includes(saved.status)) throw new Error();
            state.attempt = validateHierarchyAttempt(saved.attempt); populate(state.attempt);
            state.phase = saved.status === 'confirmed' ? 'confirmed' : 'uncertain'; state.message = saved.status === 'confirmed' ? 'Operasi sebelumnya telah dikonfirmasi berhasil. Refresh sebelum melanjutkan.' : 'Ada operasi yang belum dipastikan. Retry hanya mengirim intent dan requestId asli; tidak ada pengiriman otomatis.';
        } catch { blocked(); }
    }
    function open(mode, nodeKind = 'GROUP', node = null) {
        if (!allowed() || busy || ['uncertain', 'blocked', 'confirmed'].includes(state.phase) || !hierarchy()) return;
        Object.assign(state, initialHierarchyEditor(), { mode, nodeKind, nodeId: node?.id ?? null, name: node?.name ?? '', description: node?.description ?? '', revision: hierarchy().hierarchyRevision, nodeVersion: node?.version ?? null });
    }
    function validate() {
        state.errors = {};
        if (!state.name.trim() || state.name.trim().length > 120) state.errors.name = 'Nama harus berisi 1–120 karakter.';
        if (state.description.trim().length > 500) state.errors.description = 'Deskripsi maksimal 500 karakter.';
        if (state.mode === 'create' && (!['GROUP', 'LEAF'].includes(state.nodeKind) || (state.nodeKind === 'LEAF' && !state.parentId) || (state.parentId && !eligibleHierarchyParents(hierarchy()).some(n => n.id === state.parentId)))) state.errors.parentId = 'Pilih parent GROUP yang ACTIVE dan eligible.';
        if (state.mode === 'edit') { const n = hierarchy()?.rows.find(n => n.id === state.nodeId); if (!n || (n.name === state.name.trim() && n.description === state.description.trim())) state.errors.name = 'Ubah nama atau deskripsi sebelum menyimpan.'; }
        return !Object.keys(state.errors).length;
    }
    async function dispatch() {
        const session = { id: actor, epoch }; state.phase = 'submitting'; state.message = 'Menyimpan operasi...';
        try {
            await post(copy(state.attempt));
            // Confirmed posting never becomes an uncertain result due to storage or refresh.
            if (!same()) return;
            state.phase = 'confirmed'; state.message = 'Perubahan berhasil disimpan. Memuat konfigurasi terbaru...';
            try { save('confirmed'); } catch { state.message = 'Perubahan berhasil disimpan, tetapi status pemulihan gagal disimpan. Jangan kirim operasi baru; lakukan rekonsiliasi.'; return; }
            if (!disposed) await finish();
        } catch (error) {
            if (error instanceof ApiError && error.status === 401 && auth.user?.id === session.id && auth.sessionEpoch === session.epoch) {
                auth.invalidateSession(); try { await router.replace({ name: 'login', query: { redirect: '/allocation-settings' } }); } catch { /* session remains invalid */ } return;
            }
            if (!same() || disposed) return;
            if (state.phase === 'confirmed') { state.message = 'Perubahan berhasil disimpan. Refresh belum berhasil; jangan kirim ulang.'; return; }
            if (error instanceof ApiError && [400, 403, 409].includes(error.status)) {
                try { clear(); } catch { blocked(); return; }
                state.attempt = null; state.phase = error.status === 409 ? 'conflict' : error.status === 403 ? 'forbidden' : 'invalid';
                state.message = error.status === 409 ? 'Data telah berubah. Tidak ada overwrite otomatis. Refresh lalu tinjau ulang input untuk intent baru.' : error.status === 403 ? 'Tidak memiliki izin untuk menyimpan perubahan ini.' : 'Input ditolak server. Periksa nama, deskripsi, dan parent GROUP.';
            } else { state.phase = 'uncertain'; state.message = 'Hasil operasi belum dapat dipastikan; jangan anggap rollback. Retry eksplisit memakai payload dan requestId asli. Jika tetap tidak pasti, lakukan rekonsiliasi dengan administrator.'; }
        }
    }
    async function finish() {
        await refresh(); if (!allowed() || !hierarchy()) return;
        try { clear(); } catch { state.message = 'Perubahan berhasil disimpan, tetapi cleanup penyimpanan gagal. Jangan membuat operasi baru.'; return; }
        state.attempt = null; state.mode = ''; state.phase = 'idle'; state.message = 'Perubahan berhasil disimpan; hierarchy dan policy telah dimuat ulang.';
    }
    async function submit() {
        if (!allowed() || busy || !state.mode || !['idle', 'invalid'].includes(state.phase) || !hierarchy() || !validate()) return;
        busy = true; state.busy = true;
        try {
            const common = { requestId: uuid(), expectedHierarchyRevision: state.revision };
            const node = hierarchy().rows.find(n => n.id === state.nodeId);
            const changes = {}; if (node?.name !== state.name.trim()) changes.name = state.name.trim(); if (node?.description !== state.description.trim()) changes.description = state.description.trim();
            state.attempt = validateHierarchyAttempt({ operation: state.mode === 'create' ? 'CREATE_NODE' : 'UPDATE_NODE_METADATA', allocationId: state.mode === 'create' ? null : state.nodeId,
                body: state.mode === 'create' ? { ...common, input: { name: state.name.trim(), description: state.description.trim(), nodeKind: state.nodeKind, parentId: state.parentId || null } } : { ...common, expectedNodeVersion: state.nodeVersion, changes } });
            try { save('pending'); } catch { blocked(); return; }
            await dispatch();
        } catch { blocked(); } finally { busy = false; if (!disposed) state.busy = false; }
    }
    async function retry() { if (!allowed() || busy || state.phase !== 'uncertain' || !state.attempt) return; busy = true; state.busy = true; try { await dispatch(); } finally { busy = false; if (!disposed) state.busy = false; } }
    async function reload() {
        if (!allowed() || busy || !['conflict', 'confirmed'].includes(state.phase)) return;
        busy = true; state.busy = true;
        try {
            if (state.phase === 'confirmed') await finish();
            else { await refresh(); const h = hierarchy(), node = h?.rows.find(n => n.id === state.nodeId); if (!allowed() || !h || (state.mode === 'edit' && !node)) return;
                state.revision = h.hierarchyRevision; state.nodeVersion = node?.version ?? null; state.phase = 'idle'; state.message = 'Data terbaru dimuat. Input dipertahankan; tinjau dan simpan sebagai intent baru.'; }
        } finally { busy = false; if (!disposed) state.busy = false; }
    }
    return { restore, open, submit, retry, reload,
        cancel() { if (allowed() && !busy && !['uncertain', 'blocked', 'confirmed'].includes(state.phase)) Object.assign(state, initialHierarchyEditor()); },
        dispose() { disposed = true; }
    };
}
