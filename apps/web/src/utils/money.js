const numberFormatter = new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
});

export function formatRupiah(amount) {
    if (!Number.isSafeInteger(amount)) {
        throw new TypeError('Amount must be a safe integer');
    }

    const absoluteAmount = numberFormatter.format(Math.abs(amount));

    if (amount < 0) {
        return `-Rp${absoluteAmount}`;
    }

    return `Rp${absoluteAmount}`;
}