export function formatBasisPoints(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 10000) throw new TypeError('Invalid basis points');
    const whole = Math.floor(value / 100), remainder = value % 100;
    return `${whole}${remainder ? `.${String(remainder).padStart(2, '0')}` : ''}%`;
}

export function formatSettingsWib(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid date');
    return `${new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 19).replace('T', ' ')} WIB`;
}
