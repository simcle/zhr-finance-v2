import { transactionNumberErrorMessage } from './transaction-number-errors.js';
import { ApiError } from './api.js';
import { normalizeBookTransferInput } from './book-transfer.js';

export function toClientInput(normalized) {
    const { sourceAccountId, destinationAccountId, amount, idempotencyKey } = normalized;
    return { sourceAccountId, destinationAccountId, amount, idempotencyKey };
}

export const recoveryMessages = {
    identity: 'Identitas pengguna Book Transfer tidak valid. Posting dan retry diblokir. Masuk kembali dengan akun yang valid.',
    corrupt: 'Data percobaan Book Transfer tersimpan rusak atau tidak valid. Posting diblokir. Periksa Transaction History.',
    storage: 'Penyimpanan sesi Book Transfer gagal atau status tidak dapat dipulihkan dengan aman. Posting dan retry diblokir. Periksa Transaction History.',
    confirmed: 'Book Transfer sudah dikonfirmasi berhasil. Posting ulang diblokir. Periksa Transaction History.',
    navigation: 'Book Transfer berhasil diposting, tetapi halaman detail gagal dibuka. Jangan posting ulang. Periksa Transaction History.'
};

// The separate guard survives a failed status write or pending cleanup. A crash
// during dispatch also fails closed: stale pending data cannot silently win.
export function createBookTransferRecovery({ postBookTransfer, storage, navigate, userId, makeReactive = (value) => value }) {
    const state = makeReactive({ pending: null, blocked: false, reason: '', message: '', submitting: false, confirmedId: null, pendingConflict: false });
    const block = (reason) => {
        state.blocked = true;
        state.reason = reason;
        state.message = recoveryMessages[reason];
        state.pending = null;
    };
    // Reject identity before key construction, coercion, or any storage access.
    if (typeof userId !== 'string' || userId.trim().length === 0) {
        block('identity');
        return {
            state,
            restore() {},
            prepare() { return false; },
            async send() {}
        };
    }
    const key = `zhr-finance:pending-book-transfer:v1:${userId}`;
    const guardKey = `${key}:guard`;
    function validate(payload) {
        const normalized = toClientInput(normalizeBookTransferInput(payload));
        if (JSON.stringify(normalized) !== JSON.stringify(payload)) throw new Error('Invalid payload');
        return Object.freeze(normalized);
    }
    function restore() {
        if (state.blocked || state.submitting) return;
        let raw, guard;
        try {
            guard = storage.getItem(guardKey);
            raw = storage.getItem(key);
        } catch { block('storage'); return; }
        if (guard !== null) {
            block(guard === 'confirmed' ? 'confirmed' : 'storage');
            return;
        }
        if (raw === null) return;
        try {
            const saved = JSON.parse(raw);
            if (saved.userId !== userId) throw new Error('Invalid user');
            state.pending = validate(saved.payload);
        } catch { block('corrupt'); }
    }
    function prepare(payload) {
        if (state.blocked || state.confirmedId || state.pending || state.submitting) return false;
        restore();
        if (state.blocked || state.pending) return false;
        let frozen;
        try { frozen = validate(payload); } catch { block('corrupt'); return false; }
        try {
            storage.setItem(key, JSON.stringify({ userId, payload: frozen }));
            state.pending = frozen;
            return true;
        } catch { block('storage'); return false; }
    }
    async function send() {
        if (state.blocked || !state.pending || state.submitting) return;
        state.submitting = true;
        state.message = '';
        state.pendingConflict = false;
        try {
            try { storage.setItem(guardKey, 'dispatching'); }
            catch { block('storage'); return; }
            let posted;
            try { posted = await postBookTransfer(state.pending); }
            catch (error) {
                const numberingMessage = transactionNumberErrorMessage(error);
                const unauthorized = error instanceof ApiError && error.status === 401;
                const rejected = !numberingMessage && error instanceof ApiError && (error.status === 400 || error.status === 403 || (error.status === 409 && error.code !== 'IDEMPOTENCY_CONFLICT'));
                try {
                    if (rejected) { storage.removeItem(key); state.pending = null; }
                    // A numbering response from an obsolete attempt cannot clear a newer dispatch guard.
                    if (!numberingMessage || storage.getItem(key) === JSON.stringify({ userId, payload: state.pending })) storage.removeItem(guardKey);
                } catch {
                    block('storage');
                    if (unauthorized) return { unauthorized: true };
                    return;
                }
                if (unauthorized) return { unauthorized: true };
                state.message = numberingMessage ?? (rejected
                    ? error.status === 409
                        ? error.code === 'INSUFFICIENT_BALANCE'
                            ? 'Saldo Physical Account sumber tidak mencukupi. Periksa sumber dana.'
                            : 'Book Transfer ditolak karena konflik bisnis. Refresh katalog dan periksa kedua Physical Account serta data transaksi.'
                        : error.status === 403
                            ? 'Akun tidak memiliki izin posting Book Transfer.'
                            : 'Data Book Transfer ditolak server. Periksa kembali isian form.'
                    : 'Hasil posting belum dapat dipastikan. Jangan membuat Book Transfer baru untuk pemindahan yang sama. Periksa Transaction History atau retry dengan percobaan yang sama.');
                if (error instanceof ApiError && error.status === 409 && error.code === 'IDEMPOTENCY_CONFLICT') {
                    state.pendingConflict = true;
                    state.message = 'Identitas request berbenturan dengan intent lain. Jangan membuat key baru atau mengubah percobaan tersimpan. Periksa Transaction History dan lakukan rekonsiliasi sebelum melanjutkan.';
                }
                return { rejected, status: error.status, code: error.code };
            }
            // From here onward no exception is a posting ambiguity.
            state.pending = null;
            state.confirmedId = posted.id;
            try {
                storage.setItem(guardKey, 'confirmed');
                storage.removeItem(key);
            } catch {
                block('storage');
                state.message = `Book Transfer berhasil diposting (ID: ${posted.id}), tetapi penyimpanan status lokal gagal. Jangan posting atau retry. Periksa Transaction History.`;
                return;
            }
            try {
                const result = await navigate({ name: 'financial-transaction-detail', params: { id: posted.id } });
                if (result) throw new Error('Navigation unsuccessful');
            } catch { block('navigation'); state.message += ` ID: ${posted.id}`; return; }
            try { storage.removeItem(guardKey); }
            catch { block('confirmed'); state.message += ' Penyimpanan sesi gagal dibersihkan.'; }
        } finally { state.submitting = false; }
    }
    return { state, restore, prepare, send };
}
