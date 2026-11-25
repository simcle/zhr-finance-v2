<template>
    <input :value="formatRupiahInput(modelValue)" type="text" inputmode="numeric" :disabled="disabled" @beforeinput="beforeInput" @paste="paste" @input="fallback" />
</template>
<script setup>
import { nextTick } from 'vue';
import { editRupiahInput, formatRupiahInput, parseRupiahPaste, rupiahCaret } from '../../utils/rupiah-input.js';
const props = defineProps({ modelValue: { type: String, required: true }, disabled: Boolean });
const emit = defineEmits(['update:modelValue']);
async function apply(element, edit) {
    element.value = edit?.display ?? formatRupiahInput(props.modelValue);
    if (!edit) return;
    emit('update:modelValue', edit.raw);
    await nextTick();
    if (element.isConnected !== false) element.setSelectionRange(edit.caret, edit.caret);
}
function beforeInput(event) {
    if (props.disabled) return;
    const kinds = { deleteContentBackward: 'backward', deleteContentForward: 'forward', deleteByCut: 'delete', insertText: 'insert', insertReplacementText: 'insert' };
    const kind = kinds[event.inputType];
    if (!kind) return; // Native undo/redo and browser fallbacks are reconciled by input.
    event.preventDefault();
    const text = kind === 'insert' ? event.data ?? '' : '';
    const element = event.target;
    void apply(element, editRupiahInput(props.modelValue, element.selectionStart, element.selectionEnd, text, kind));
}
function paste(event) {
    event.preventDefault();
    if (props.disabled) return;
    const raw = parseRupiahPaste(event.clipboardData?.getData('text') ?? '');
    if (raw === null) return;
    const element = event.target;
    void apply(element, editRupiahInput(props.modelValue, element.selectionStart, element.selectionEnd, raw));
}
function fallback(event) {
    const element = event.target;
    if (props.disabled) { element.value = formatRupiahInput(props.modelValue); return; }
    const caret = element.selectionStart;
    const raw = element.value === '' ? '' : parseRupiahPaste(element.value);
    if (raw === null) { void apply(element, null); return; }
    const offset = element.value.slice(0, caret).replaceAll('.', '').length;
    const display = formatRupiahInput(raw);
    void apply(element, { raw, display, caret: rupiahCaret(display, offset) });
}
</script>
