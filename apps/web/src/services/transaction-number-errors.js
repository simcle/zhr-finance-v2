import { ApiError } from './api.js';

// Only the approved status/code pairs; never surface backend implementation details.
export function transactionNumberErrorMessage(error) {
    if (!(error instanceof ApiError)) return null;
    if (error.status === 409 && error.code === 'TRANSACTION_NUMBER_EXHAUSTED') {
        return 'Nomor transaksi untuk hari posting ini telah habis. Periksa Transaction History; jangan buat key baru untuk percobaan yang belum pasti.';
    }
    if (error.status === 503 && error.code === 'TRANSACTION_NUMBER_NOT_READY') {
        return 'Layanan penomoran transaksi belum siap. Hubungi pengelola; pertahankan intent dan key jika hasil sebelumnya belum pasti.';
    }
    if (error.status === 503 && error.code === 'TRANSACTION_NUMBER_BUSY') {
        return 'Penomoran transaksi sedang sibuk. Pulihkan percobaan yang sama secara eksplisit; jangan membuat key baru.';
    }
    return null;
}
