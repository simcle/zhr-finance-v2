const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const LOCAL_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function wibLocalToUtcIso(value) {
    const match =
        typeof value === 'string'
            ? LOCAL_PATTERN.exec(value)
            : null;

    if (!match) {
        throw new TypeError(
            'Tanggal transaksi harus menggunakan format WIB yang valid.'
        );
    }

    const [, y, mo, d, h, mi] = match;

    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = Number(h);
    const minute = Number(mi);

    if (
        year < 1000 ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31 ||
        hour > 23 ||
        minute > 59
    ) {
        throw new TypeError(
            'Tanggal atau waktu WIB tidak valid.'
        );
    }

    const wallTime = Date.UTC(
        year,
        month - 1,
        day,
        hour,
        minute
    );

    const check = new Date(wallTime);

    if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() !== month - 1 ||
        check.getUTCDate() !== day ||
        check.getUTCHours() !== hour ||
        check.getUTCMinutes() !== minute
    ) {
        throw new TypeError(
            'Tanggal kalender WIB tidak valid.'
        );
    }

    return new Date(
        wallTime - WIB_OFFSET_MS
    ).toISOString();
}

export function utcToWibLocal(value) {
    const date = value instanceof Date
        ? value
        : new Date(value);

    if (!Number.isFinite(date.getTime())) {
        throw new TypeError(
            'Tanggal UTC tidak valid.'
        );
    }

    return new Date(
        date.getTime() + WIB_OFFSET_MS
    ).toISOString().slice(0, 16);
}

export function currentWibLocal() {
    return utcToWibLocal(new Date());
}