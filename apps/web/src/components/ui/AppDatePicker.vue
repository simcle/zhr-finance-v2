<template>
    <div class="date-picker">
        <label :for="id" class="date-label">{{ label }}</label>
        <Popover v-slot="{ close }">
            <PopoverButton :id="id" ref="trigger" class="date-control" :class="{ invalid, 'date-placeholder': !modelValue }" :disabled="disabled" :aria-label="`${label}: ${modelValue ? display(modelValue) : 'Pilih tanggal'}`" :aria-invalid="invalid" @click="openCalendar">
                <span>{{ modelValue ? display(modelValue) : 'dd/MM/yyyy' }}</span>
                <CalendarDays :size="17" aria-hidden="true" />
            </PopoverButton>
            <PopoverPanel focus role="dialog" :aria-label="`Kalender ${label}`" class="date-panel">
                <div class="date-header">
                    <button type="button" :disabled="previousDisabled" :aria-label="mode === 'DATE' ? 'Bulan sebelumnya' : mode === 'MONTH' ? 'Tahun sebelumnya' : 'Kelompok tahun sebelumnya'" @click="navigateHeader(-1)"><ChevronLeft :size="17" aria-hidden="true" /></button>
                    <div class="date-heading" aria-live="polite">
                        <button v-if="mode === 'DATE'" type="button" aria-label="Pilih bulan" @click="setMode('MONTH')">{{ months[month - 1] }}</button>
                        <button v-if="mode !== 'YEAR'" type="button" aria-label="Pilih tahun" @click="setMode('YEAR')">{{ year }}</button>
                        <span v-else>{{ yearStart }}–{{ yearStart + 11 }}</span>
                    </div>
                    <button type="button" :disabled="nextDisabled" :aria-label="mode === 'DATE' ? 'Bulan berikutnya' : mode === 'MONTH' ? 'Tahun berikutnya' : 'Kelompok tahun berikutnya'" @click="navigateHeader(1)"><ChevronRight :size="17" aria-hidden="true" /></button>
                </div>
                <div v-if="mode === 'MONTH'" class="date-choice-grid" role="group" :aria-label="`Pilih bulan tahun ${year}`">
                    <button v-for="(name, index) in months" :key="name" :ref="el => choiceButtons[index] = el" type="button" :disabled="monthDisabled(index + 1)" :aria-label="`${name} ${year}`" :aria-pressed="month === index + 1" :aria-current="todayParts.y === year && todayParts.m === index + 1 ? 'true' : undefined" :class="{ selected: month === index + 1 }" @keydown="choiceKey($event, index)" @click="selectMonth(index + 1)">{{ name }}</button>
                </div>
                <div v-else-if="mode === 'YEAR'" class="date-choice-grid" role="group" aria-label="Pilih tahun">
                    <button v-for="index in 12" :key="yearStart + index - 1" :ref="el => choiceButtons[index - 1] = el" type="button" :disabled="yearDisabled(yearStart + index - 1)" :aria-label="`Tahun ${yearStart + index - 1}`" :aria-pressed="year === yearStart + index - 1" :aria-current="todayParts.y === yearStart + index - 1 ? 'true' : undefined" :class="{ selected: year === yearStart + index - 1 }" @keydown="choiceKey($event, index - 1)" @click="selectYear(yearStart + index - 1)">{{ yearStart + index - 1 }}</button>
                </div>
                <div v-else class="date-grid" role="grid" :aria-label="`${months[month - 1]} ${year}`">
                    <div role="row" class="date-row"><span v-for="day in weekdays" :key="day" role="columnheader" class="date-weekday">{{ day }}</span></div>
                    <div v-for="(week, index) in weeks" :key="index" role="row" class="date-row">
                        <template v-for="(day, column) in week" :key="column">
                            <button v-if="day" :ref="el => { if (el) dayButtons[day] = el; }" type="button" role="gridcell" :disabled="dayDisabled(day)" :aria-selected="iso(year, month, day) === modelValue" :aria-label="`${day} ${months[month - 1]} ${year}`" :aria-current="iso(year, month, day) === today ? 'date' : undefined" :class="{ selected: iso(year, month, day) === modelValue }" @keydown="dayKey($event, day)" @click="choose(day, close)">{{ day }}</button>
                            <span v-else role="gridcell" aria-disabled="true"></span>
                        </template>
                    </div>
                </div>
            </PopoverPanel>
        </Popover>
    </div>
</template>
<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/vue';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-vue-next';
const props = defineProps({ modelValue: { type: String, required: true }, id: { type: String, required: true }, label: { type: String, required: true }, disabled: Boolean, invalid: Boolean, maxDate: { type: String, default: undefined }, resetKey: { type: Number, default: 0 } });
const emit = defineEmits(['update:modelValue', 'validity-change']);
const months = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const weekdays = ['Sen','Sel','Rab','Kam','Jum','Sab','Min'];
const daysIn = (y, m) => [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28,31,30,31,30,31,31,30,31,30,31][m - 1];
const iso = (y,m,d) => `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
function parse(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    const [y,m,d] = match.slice(1).map(Number);
    return y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y,m) ? { y,m,d } : null;
}
function display(value) { const date = parse(value); return date ? `${String(date.d).padStart(2,'0')}/${String(date.m).padStart(2,'0')}/${date.y}` : value; }
// Only today's marker uses an instant. Model dates are parsed as calendar parts, never converted.
const today = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Jakarta', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
const initial = parse(props.modelValue) ?? parse(today);
const year = ref(initial.y), month = ref(initial.m), text = ref(display(props.modelValue));
const trigger = ref(null), dayButtons = ref([]), choiceButtons = ref([]);
const mode = ref('DATE');
const todayParts = parse(today);
const groupStart = value => Math.max(1000, Math.min(9988, Math.floor(value / 12) * 12));
const yearStart = ref(groupStart(year.value));
const previousDisabled = computed(() => mode.value === 'DATE' ? atStart.value : mode.value === 'MONTH' ? year.value <= 1000 : yearStart.value <= 1000);
const nextDisabled = computed(() => mode.value === 'DATE' ? atEnd.value : mode.value === 'MONTH' ? !ceiling.value || year.value >= ceiling.value.y : !ceiling.value || yearStart.value + 12 > ceiling.value.y);
const count = computed(() => daysIn(year.value, month.value));
const offset = computed(() => (new Date(Date.UTC(year.value,month.value-1,1)).getUTCDay()+6)%7);
const weeks = computed(() => {
    const cells = Array.from({ length: Math.ceil((offset.value + count.value) / 7) * 7 }, (_, index) => index >= offset.value && index < offset.value + count.value ? index - offset.value + 1 : null);
    return Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
});
const atStart = computed(() => year.value === 1000 && month.value === 1);
const ceiling = computed(() => props.maxDate === undefined ? { y:9999,m:12,d:31 } : parse(props.maxDate));
// An invalid explicit maximum fails closed without rewriting an existing selection.
const yearDisabled = value => !ceiling.value || value > ceiling.value.y;
const monthDisabled = value => !ceiling.value || year.value > ceiling.value.y || (year.value === ceiling.value.y && value > ceiling.value.m);
const dayDisabled = value => !ceiling.value || iso(year.value,month.value,value) > iso(ceiling.value.y,ceiling.value.m,ceiling.value.d);
const atEnd = computed(() => !ceiling.value || year.value * 12 + month.value >= ceiling.value.y * 12 + ceiling.value.m);
function sync() { text.value = display(props.modelValue); emit('validity-change', props.modelValue === '' || !!parse(props.modelValue)); }
watch(() => props.modelValue, sync);
watch(() => props.resetKey, sync);
function openCalendar() { const d = parse(props.modelValue) ?? parse(today); const visible = ceiling.value && iso(d.y,d.m,d.d) > iso(ceiling.value.y,ceiling.value.m,ceiling.value.d) ? ceiling.value : d; year.value = visible.y; month.value = visible.m; mode.value = 'DATE'; }
function navigate(delta) {
    const index = year.value * 12 + month.value - 1 + delta;
    if (index < 1000*12 || !ceiling.value || index > ceiling.value.y*12+ceiling.value.m-1) return;
    year.value = Math.floor(index/12); month.value = index%12+1;
}
async function setMode(value) {
    mode.value = value;
    if (value === 'YEAR') yearStart.value = groupStart(year.value);
    await nextTick();
    if (value === 'DATE') dayButtons.value[Math.min(parse(props.modelValue)?.d ?? 1, lastDay.value)]?.focus();
    else choiceButtons.value[value === 'MONTH' ? month.value - 1 : year.value - yearStart.value]?.focus();
}
function navigateHeader(delta) {
    if ((delta < 0 && previousDisabled.value) || (delta > 0 && nextDisabled.value)) return;
    if (mode.value === 'DATE') navigate(delta);
    else if (mode.value === 'MONTH') year.value += delta;
    else yearStart.value = Math.max(1000, Math.min(9988, yearStart.value + delta * 12));
}
async function selectMonth(value) { if (props.disabled || monthDisabled(value)) return; month.value = value; await setMode('DATE'); }
async function selectYear(value) { if (props.disabled || yearDisabled(value)) return; year.value = value; if (ceiling.value && year.value === ceiling.value.y) month.value = Math.min(month.value, ceiling.value.m); await setMode('DATE'); }
async function choiceKey(event, index) {
    let target;
    if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = 11;
    else if (event.key === 'PageUp' || event.key === 'PageDown') { navigateHeader(event.key === 'PageUp' ? -1 : 1); target = index; }
    else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) target = (index + {ArrowLeft:-1,ArrowRight:1,ArrowUp:-3,ArrowDown:3}[event.key] + 12) % 12;
    else return;
    event.preventDefault(); await nextTick();
    const last = mode.value === 'MONTH' ? (year.value === ceiling.value?.y ? ceiling.value.m - 1 : 11) : Math.min(11,(ceiling.value?.y ?? yearStart.value - 1)-yearStart.value);
    if (last >= 0) choiceButtons.value[Math.min(target,last)]?.focus();
}
function choose(day, close) {
    if (props.disabled || dayDisabled(day)) return;
    const value = iso(year.value,month.value,day);
    text.value = display(value); emit('validity-change',true); emit('update:modelValue',value);
    close(trigger.value?.$el ?? trigger.value);
}
const lastDay = computed(() => !ceiling.value ? 0 : year.value === ceiling.value.y && month.value === ceiling.value.m ? ceiling.value.d : count.value);
async function dayKey(event, day) {
    let target = day;
    const weekday = (offset.value+day-1)%7;
    if (event.key === 'Home') target = Math.max(1,day-weekday);
    else if (event.key === 'End') target = Math.min(count.value,day+6-weekday);
    else if (['PageUp','PageDown'].includes(event.key)) { navigate(event.key === 'PageUp' ? -1 : 1); target = Math.min(day,count.value); }
    else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
        target += {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
        if (target < 1) { if (atStart.value) target=1; else { navigate(-1); target += count.value; } }
        else if (target > count.value) { if (atEnd.value) target=count.value; else { target -= count.value; navigate(1); } }
    } else return;
    event.preventDefault(); await nextTick(); if (lastDay.value > 0) dayButtons.value[Math.min(target,lastDay.value)]?.focus();
}
</script>
<style scoped>
.date-picker { position: relative; min-width: 0; }
.date-label { display: block; margin-bottom: 6px; font-size: var(--label-size); font-weight: 500; color: var(--color-text-secondary); }
.date-picker :deep(.date-control) { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: var(--control-height); padding: 0 11px; border: 1px solid var(--color-control-border); border-radius: 5px; background: var(--color-surface); color: var(--color-text-primary); text-align: left; font-size: var(--body-size); }
.date-picker :deep(.date-control:focus-visible) { border: 2px solid var(--color-primary); padding-inline: 10px; outline: none; box-shadow: none; }
.date-control > span { min-width: 0; }
.date-control > svg { flex-shrink: 0; }
.date-picker :deep(.date-control.date-placeholder) { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
.date-picker :deep(.date-control.invalid) { border-color: var(--color-danger); }
.date-picker :deep(.date-control:disabled) { background: var(--color-canvas); color: var(--color-text-muted); opacity: .6; }
.date-picker :deep(.date-panel button:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: -3px; }
.date-picker :deep(.date-panel) { position: absolute; top: calc(100% + 8px); left: 0; width: 320px; max-width: calc(100vw - 40px); z-index: 50; padding: 12px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 8px; box-shadow: 0 6px 18px #0f172a14; }
.date-header { display: grid; grid-template-columns: 32px 1fr 32px; align-items: center; text-align: center; font-size: var(--body-size); font-weight: 600; }
.date-header button { display: flex; align-items: center; justify-content: center; height: 32px; }
.date-heading { display: flex; align-items: center; justify-content: center; gap: 4px; }
.date-heading button { padding-inline: 6px; border-radius: 5px; }
.date-choice-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 4px; margin-top: 8px; }
.date-choice-grid button { height: 40px; border-radius: 5px; font-size: var(--secondary-size); }
.date-choice-grid button:hover { background: var(--color-surface-muted); }
.date-choice-grid button[aria-current="true"] { text-decoration: underline; text-underline-offset: 4px; }
.date-choice-grid button.selected, .date-choice-grid button.selected:hover { background: var(--color-primary); color: white; }
.date-grid { display: grid; grid-template-columns: repeat(7,minmax(0,1fr)); gap: 2px; }
.date-row { display: contents; }
.date-weekday { padding-block: 8px; font-size: 11px; text-align: center; color: var(--color-text-muted); }
.date-grid button { height: 36px; border-radius: 5px; font-size: var(--secondary-size); }
.date-grid button:hover, .date-header button:hover:not(:disabled) { background: var(--color-surface-muted); }
.date-grid button[aria-current="date"]:not(.selected) { text-decoration: underline; text-underline-offset: 4px; color: var(--color-primary-hover); font-weight: 500; }
.date-grid button.selected, .date-grid button.selected:hover { background: var(--color-primary); color: white; font-weight: 600; text-decoration: none; }
.date-picker :deep(button:disabled) { opacity: .5; cursor: not-allowed; }
</style>
