import { transactionNumberErrorMessage } from './transaction-number-errors.js';
import { ApiError } from './api.js';
import { normalizeCashOutInput } from './cash-out.js';

export function toClientInput(normalized) {
    const { accountId, allocationId, amount, transactionAt, description, idempotencyKey } = normalized;
    return { accountId, allocationId, amount, transactionAt, description, idempotencyKey };
}

export const recoveryMessages = {
    identity: 'Identitas pengguna Cash Out tidak valid. Posting dan retry diblokir. Masuk kembali dengan akun yang valid.',
    corrupt: 'Data percobaan Cash Out tersimpan rusak atau tidak valid. Posting diblokir. Periksa Transaction History.',
    storage: 'Penyimpanan sesi Cash Out gagal atau status tidak dapat dipulihkan dengan aman. Posting dan retry diblokir. Periksa Transaction History.',
    confirmed: 'Cash Out sudah dikonfirmasi berhasil. Posting ulang diblokir. Periksa Transaction History.',
    navigation: 'Cash Out berhasil diposting, tetapi halaman detail gagal dibuka. Jangan posting ulang. Periksa Transaction History.'
};

// The separate guard survives a failed status write or pending cleanup. A crash
// during dispatch also fails closed: stale pending data cannot silently win.
export function createCashOutRecovery({ postCashOut, storage, navigate, userId, makeReactive = (value) => value }) {
    const state = makeReactive({ pending: null, blocked: false, reason: '', message: '', submitting: false });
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
    const key = `zhr-finance:pending-cash-out:v1:${userId}`;
    const guardKey = `${key}:guard`;
    function validate(payload) {
        const normalized = toClientInput(normalizeCashOutInput(payload));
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
        if (state.blocked || state.pending || state.submitting) return false;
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
        try {
            try { storage.setItem(guardKey, 'dispatching'); }
            catch { block('storage'); return; }
            let posted;
            try { posted = await postCashOut(state.pending); }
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
                            ? 'Saldo Physical Account atau Allocation LEAF tidak mencukupi. Periksa kedua sumber dana.'
                            : 'Cash Out ditolak karena konflik bisnis. Periksa rekening, Allocation LEAF, dan data transaksi.'
                        : error.status === 403
                            ? 'Akun tidak memiliki izin posting Cash Out.'
                            : 'Data Cash Out ditolak server. Periksa kembali isian form.'
                    : 'Hasil posting belum dapat dipastikan. Jangan membuat Cash Out baru untuk pengeluaran yang sama. Periksa Transaction History atau retry dengan percobaan yang sama.');
                return { rejected };
            }
            // From here onward no exception is a posting ambiguity.
            state.pending = null;
            try {
                storage.setItem(guardKey, 'confirmed');
                storage.removeItem(key);
            } catch {
                block('storage');
                state.message = `Cash Out berhasil diposting (ID: ${posted.id}), tetapi penyimpanan status lokal gagal. Jangan posting atau retry. Periksa Transaction History.`;
                return;
            }
            try {
                const result = await navigate({ name: 'financial-transaction-detail', params: { id: posted.id } });
                if (result) throw new Error('Navigation unsuccessful');
            } catch { block('navigation'); return; }
            try { storage.removeItem(guardKey); }
            catch { block('confirmed'); state.message += ' Penyimpanan sesi gagal dibersihkan.'; }
        } finally { state.submitting = false; }
    }
    return { state, restore, prepare, send };
}
