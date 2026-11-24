<template>
    <div class="month-picker">
    <Popover v-slot="{ close }">
        <PopoverButton ref="trigger" class="month-trigger" :disabled="disabled" :aria-label="`${label}: ${displayValue}`" :aria-invalid="!selected || undefined" @click="resetYear">
            <CalendarDays :size="17" aria-hidden="true" />
            <span>{{ displayValue }}</span>
            <ChevronDown :size="16" aria-hidden="true" class="ml-auto" />
        </PopoverButton>
        <PopoverPanel focus role="dialog" class="month-panel" :aria-label="label">
            <div class="month-year">
                <button type="button" aria-label="Tahun sebelumnya" :disabled="year <= 1000" @click="year--"><ChevronLeft :size="18" aria-hidden="true" /></button>
                <span aria-live="polite" aria-atomic="true">{{ year }}</span>
                <button type="button" aria-label="Tahun berikutnya" :disabled="year >= 9998" @click="year++"><ChevronRight :size="18" aria-hidden="true" /></button>
            </div>
            <div class="month-grid" role="group" :aria-label="`Bulan tahun ${year}`">
                <button v-for="(month, index) in months" :key="month" :ref="el => monthButtons[index] = el" type="button"
                    :aria-label="`${month} ${year}`" :aria-pressed="selected?.year === year && selected.month === index + 1"
                    :class="{ selected: selected?.year === year && selected.month === index + 1 }"
                    @keydown="moveFocus($event, index)" @click="selectMonth(index, close)">{{ month }}</button>
            </div>
        </PopoverPanel>
    </Popover>
    </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/vue';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-vue-next';

const props = defineProps({
    modelValue: { type: String, required: true },
    label: { type: String, default: 'Pilih bulan' },
    disabled: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue']);
const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
// Same four-digit range as the Dashboard API; no Date parsing or timezone conversion.
const selected = computed(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(props.modelValue)) return null;
    const year = Number(props.modelValue.slice(0, 4));
    return year >= 1000 && year <= 9998 ? { year, month: Number(props.modelValue.slice(5)) } : null;
});
const displayValue = computed(() => selected.value ? `${months[selected.value.month - 1]} ${selected.value.year}` : 'Pilih bulan');
const year = ref(selected.value?.year ?? 1000);
const trigger = ref(null);
const monthButtons = ref([]);
function resetYear() { year.value = selected.value?.year ?? 1000; }
watch(() => props.modelValue, resetYear);
function selectMonth(index, close) {
    if (props.disabled) return;
    emit('update:modelValue', `${year.value}-${String(index + 1).padStart(2, '0')}`);
    close(trigger.value?.$el ?? trigger.value);
}
function moveFocus(event, index) {
    const offsets = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 };
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 11;
    else if (event.key in offsets) next = (index + offsets[event.key] + 12) % 12;
    else return;
    event.preventDefault();
    monthButtons.value[next]?.focus();
}
</script>

<style scoped>
.month-picker { position: relative; width: 220px; max-width: 100%; flex: 0 0 auto; }
.month-picker :deep(.month-trigger) { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--space-2); width: 100%; height: var(--control-height); padding: 0 var(--space-3); border: 1px solid var(--color-control-border); border-radius: var(--control-radius); background: var(--color-surface); color: var(--color-text-primary); font-size: var(--body-size); text-align: left; }
.month-picker :deep(.month-trigger > svg) { flex-shrink: 0; }
.month-picker :deep(.month-trigger > span) { white-space: nowrap; min-width: 0; }
.month-picker :deep(.month-trigger:hover:not(:disabled)) { border-color: var(--color-primary); }
.month-picker :deep(.month-panel) { position: absolute; top: calc(100% + var(--space-2)); right: 0; z-index: 40; width: 310px; max-width: calc(100vw - 40px); padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--card-radius); background: var(--color-surface); box-shadow: 0 8px 24px #0f172a14; }
.month-year { display: grid; grid-template-columns: 34px minmax(0, 1fr) 34px; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); font-weight: 600; text-align: center; }
.month-year button { display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; }
.month-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-1); }
.month-grid button { min-width: 0; height: 40px; }
.month-picker :deep(.month-panel button) { border-radius: var(--control-radius); font-size: var(--secondary-size); }
.month-picker :deep(.month-panel button:hover:not(:disabled)) { background: var(--color-surface-muted); }
.month-picker :deep(.month-grid button.selected), .month-picker :deep(.month-grid button.selected:hover) { background: var(--color-primary); color: white; }
.month-picker :deep(button:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: 2px; box-shadow: none; }
.month-picker :deep(button:disabled) { opacity: .5; cursor: not-allowed; }
</style>
