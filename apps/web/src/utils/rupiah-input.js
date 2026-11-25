// String-only editing: financial validation remains the posting service's responsibility.
export function formatRupiahInput(raw) {
    return /^\d*$/.test(raw) ? raw.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : raw;
}
export function parseRupiahPaste(value) {
    if (/^\d+$/.test(value)) return value;
    if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(value)) return value.replaceAll('.', '');
    return null;
}
export function rupiahCaret(display, digitOffset) {
    if (digitOffset <= 0) return 0;
    let count = 0;
    for (let index = 0; index < display.length; index++) {
        if (/\d/.test(display[index]) && ++count === digitOffset) return index + 1;
    }
    return display.length;
}
export function editRupiahInput(raw, start, end, inserted, kind = 'insert') {
    if (!/^\d*$/.test(raw)) return null;
    const display = formatRupiahInput(raw);
    let from = display.slice(0, start).replaceAll('.', '').length;
    let to = display.slice(0, end).replaceAll('.', '').length;
    if (kind === 'backward' && start === end) from = Math.max(0, from - 1);
    if (kind === 'forward' && start === end) to = Math.min(raw.length, to + 1);
    if (!/^\d*$/.test(inserted)) return null;
    const value = raw.slice(0, from) + inserted + raw.slice(to);
    const formatted = formatRupiahInput(value);
    return { raw: value, display: formatted, caret: rupiahCaret(formatted, from + inserted.length) };
}
