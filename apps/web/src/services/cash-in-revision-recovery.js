import { ApiError } from './api.js';
import { normalizeRevisionIntent, revisionReceipt, revisionError } from './cash-in-revision.js';

// Same supported persistence mechanism as ordinary posting: per-user sessionStorage,
// validated frozen intent plus a dispatch guard. No localStorage, cookies or server workflow.
export function createRevisionRecovery({userId, storage, post, isCurrent = () => true, makeReactive = value => value}) {
    const state = makeReactive({pending: null, uncertain: false, receipt: null, submitting: false, blocked: false, message: ''});
    const key = `zhr-finance:pending-cash-in-revision:v1:${userId}`, guard = `${key}:guard`;
    const validUser = typeof userId === 'string' && /^[a-f0-9]{24}$/i.test(userId);
    const block = () => { state.blocked = true; state.message = 'Recovery lokal tidak dapat divalidasi atau disimpan. Jangan membuat operasi baru. Periksa Transaction History dan hubungi pengelola.'; };
    const validate = input => {
        const intent = normalizeRevisionIntent(input, true);
        if (JSON.stringify(intent) !== JSON.stringify(input)) throw Error('Noncanonical intent');
        return intent;
    };
    // Only unresolved confirmed intent is persisted. Receipts stay in memory.
    const save = (phase, intent) => storage.setItem(key, JSON.stringify({userId, phase, intent}));
    function owns(intent, allowConfirmed = false) {
        const raw = storage.getItem(key);
        if (raw === null) return false;
        const saved = JSON.parse(raw);
        return saved.userId === userId && (['prepared', 'uncertain'].includes(saved.phase) || allowConfirmed && saved.phase === 'confirmed') && JSON.stringify(validate(saved.intent)) === JSON.stringify(intent);
    }
    function clearResolved(intent) {
        // An obsolete response must never clear/overwrite a newer operation.
        if (!owns(intent, true)) return;
        storage.setItem(guard, 'confirmed');
        storage.removeItem(key);
        storage.removeItem(guard);
    }
    function restore() {
        if (!validUser) { block(); return; }
        try {
            const raw = storage.getItem(key), marker = storage.getItem(guard);
            if (raw === null) { if (marker !== null) block(); return; }
            const saved = JSON.parse(raw);
            if (saved.userId !== userId || !['prepared', 'uncertain', 'confirmed'].includes(saved.phase) ||
                ![null, 'dispatching', 'confirmed'].includes(marker)) throw Error('Invalid recovery');
            const intent = validate(saved.intent);
            if (saved.phase === 'confirmed') {
                const receipt = revisionReceipt(saved.receipt, intent);
                if (receipt.postedBy !== userId) throw Error('Wrong receipt actor');
                state.receipt = receipt;
                clearResolved(intent); // Migrate a validated legacy confirmed receipt.
                return;
            }
            if (marker === 'confirmed') throw Error('Inconsistent confirmation');
            state.pending = intent;
            state.uncertain = saved.phase === 'uncertain' || marker === 'dispatching';
            state.message = state.uncertain ? 'Hasil percobaan sebelumnya belum pasti. Intent dikunci; hanya retry dengan key yang sama.' : 'Percobaan tersimpan belum selesai. Lanjutkan hanya dengan intent dan key yang sama.';
        } catch { block(); }
    }
    function prepare(value) {
        if (!validUser || !isCurrent() || state.blocked || state.pending || state.submitting) return false;
        try {
            const intent = validate(value);
            if (state.receipt?.originalTransactionId === intent.sourceId) return false;
            if (storage.getItem(key) !== null || storage.getItem(guard) !== null) { block(); return false; }
            save('prepared', intent);
            storage.removeItem(guard);
            state.pending = intent;
            state.uncertain = false;
            state.receipt = null;
            state.message = '';
            return true;
        } catch { block(); return false; }
    }
    async function send() {
        if (!isCurrent() || state.blocked || !state.pending || state.submitting) return null;
        const intent = state.pending, previouslyUncertain = state.uncertain;
        state.submitting = true;
        state.message = '';
        try {
            try { if (!owns(intent)) { block(); return null; } storage.setItem(guard, 'dispatching'); }
            catch { block(); return null; }
            let receipt;
            try {
                receipt = revisionReceipt(await post(intent), intent);
                if (receipt.postedBy !== userId) throw new ApiError(502, 'INVALID_RESPONSE', 'Invalid receipt actor');
            } catch (error) {
                const rejected = !previouslyUncertain && error instanceof ApiError &&
                    (error.status === 400 || error.status === 403 || error.status === 404 || error.status === 409 && error.code !== 'IDEMPOTENCY_CONFLICT');
                try {
                    if (!owns(intent)) return null;
                    if (rejected) { storage.removeItem(key); storage.removeItem(guard); state.pending = null; }
                    else { save('uncertain', intent); state.uncertain = true; }
                } catch { block(); }
                if (isCurrent()) state.message = revisionError(error, true) + (!rejected ? ' Intent dan key tetap dikunci sampai hasil terkonfirmasi.' : '');
                return {error, rejected};
            }
            // A verified receipt is definitive, even if local persistence later fails.
            try { clearResolved(intent); }
            catch { block(); }
            state.pending = null;
            state.uncertain = false;
            if (isCurrent()) state.receipt = receipt;
            return isCurrent() ? {receipt} : null;
        } finally { state.submitting = false; }
    }
    return {state, restore, prepare, send};
}
