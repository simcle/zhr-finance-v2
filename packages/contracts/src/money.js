
export function isRupiahInteger(value) {
    return typeof value === 'number' &&
        Number.isSafeInteger(value);
}

export function isPositiveRupiah(value) {
    return isRupiahInteger(value) && value > 0;
}

export function assertRupiahInteger(value, fieldName = 'amount') {
    if (!isRupiahInteger(value)) {
        throw new TypeError(
            `${fieldName} must be a safe integer Rupiah`
        );
    }

    return value;
}

export function assertPositiveRupiah(value, fieldName = 'amount') {
    if (!isPositiveRupiah(value)) {
        throw new RangeError(
            `${fieldName} must be a positive safe integer Rupiah`
        );
    }

    return value;
}

export function sumRupiah(amounts) {
    if (!Array.isArray(amounts)) {
        throw new TypeError('amounts must be an array');
    }

    let total = 0;

    for (const amount of amounts) {
        assertRupiahInteger(amount);

        total += amount;

        if (!Number.isSafeInteger(total)) {
            throw new RangeError('Rupiah total exceeds safe integer range');
        }
    }

    return total;
}
