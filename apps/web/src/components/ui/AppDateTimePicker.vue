<template>
    <div ref="anchor" class="date-picker">
        <label :for="id" class="date-label">{{ label }}</label>
        <Popover v-slot="{ close }">
            <PopoverButton :id="id" ref="trigger" class="date-control" :class="{ invalid, 'date-placeholder': !modelValue }" :disabled="disabled" :aria-label="`${label}: ${modelValue ? displayDateTime(modelValue) : 'Pilih tanggal dan waktu'}`" :aria-invalid="invalid" @click="openCalendar">
                <span>{{ modelValue ? displayDateTime(modelValue) : 'dd/MM/yyyy, HH.mm' }}</span>
                <CalendarDays :size="17" aria-hidden="true" />
            </PopoverButton>
            <PopoverPanel focus role="dialog" :aria-label="`Kalender ${label}`" class="date-panel" :style="{ left: `${panelLeft}px` }">
                <div class="datetime-calendar">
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
                            <button v-if="day" :ref="el => { if (el) dayButtons[day] = el; }" type="button" role="gridcell" :disabled="dayDisabled(day)" :aria-selected="iso(year, month, day) === draftDate" :aria-label="`${day} ${months[month - 1]} ${year}`" :aria-current="iso(year, month, day) === today ? 'date' : undefined" :class="{ selected: iso(year, month, day) === draftDate }" @keydown="dayKey($event, day)" @click="choose(day, close)">{{ day }}</button>
                            <span v-else role="gridcell" aria-disabled="true"></span>
                        </template>
                    </div>
                </div>
                </div>
                <div class="datetime-side">
                <div class="datetime-side-heading"><strong>Waktu</strong><span>WIB</span></div>
                <div ref="timeControl" class="datetime-time" role="group" aria-label="Waktu WIB" @focusout="leaveTimeControl">
                    <template v-for="(segment, index) in ['hour', 'minute']" :key="segment">
                        <span v-if="index" class="time-colon" aria-hidden="true">:</span>
                        <div class="time-segment">
                            <button :ref="el => { if (el) segmentButtons[segment] = el; }" type="button" class="time-segment-trigger" :disabled="disabled" :aria-label="segment === 'hour' ? 'Jam' : 'Menit'" aria-haspopup="listbox" :aria-expanded="activeSegment === segment" :aria-controls="activeSegment === segment ? `${id}-${segment}-list` : undefined" @click="toggleSegment(segment)" @keydown="segmentKey($event, segment)">{{ segment === 'hour' ? hour : minute }}</button>
                            <div v-if="activeSegment === segment" :id="`${id}-${segment}-list`" ref="timeList" class="time-options" role="listbox" tabindex="0" :aria-label="segment === 'hour' ? 'Pilih jam' : 'Pilih menit'" :aria-activedescendant="`${id}-${segment}-${timeIndex}`" @keydown="segmentKey($event, segment)">
                                <button v-for="(value, optionIndex) in segment === 'hour' ? hours : minutes" :id="`${id}-${segment}-${optionIndex}`" :key="value" type="button" role="option" tabindex="-1" :aria-selected="value === (segment === 'hour' ? hour : minute)" :class="{ 'time-option-active': timeIndex === optionIndex }" @click="commitSegment(value)">{{ value }}</button>
                            </div>
                        </div>
                    </template>
                </div>
                <p v-if="timeError" role="alert" class="datetime-error">{{ timeError }}</p>
                <p v-if="draftError" role="alert" class="datetime-error">{{ draftError }}</p>
                <button type="button" class="datetime-apply" :disabled="disabled || !draftDate || !!timeError" @click="applyDateTime(close)">Gunakan</button>
                </div>
            </PopoverPanel>
        </Popover>
    </div>
</template>
<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/vue';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-vue-next';
import { wibLocalToUtcIso } from '../../utils/cash-in-wib.js';
const props = defineProps({ modelValue: { type: String, required: true }, id: { type: String, required: true }, label: { type: String, required: true }, disabled: Boolean, invalid: Boolean, maxDate: { type: String, default: undefined }, resetKey: { type: Number, default: 0 } });
const emit = defineEmits(['update:modelValue']);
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
const initial = parse(props.modelValue.slice(0,10)) ?? parse(today);
const year = ref(initial.y), month = ref(initial.m);
const draftDate = ref(''), hour = ref('00'), minute = ref('00'), draftError = ref('');
const hours = Array.from({ length:24 }, (_, value) => String(value).padStart(2,'0'));
const minutes = Array.from({ length:60 }, (_, value) => String(value).padStart(2,'0'));
function displayDateTime(value) {
    try { wibLocalToUtcIso(value); return `${display(value.slice(0,10))}, ${value.slice(11).replace(':','.')}`; }
    catch { return value; }
}
const anchor = ref(null), panelLeft = ref(0);
let browserView;
function positionPanel() {
    const rect = anchor.value?.getBoundingClientRect?.();
    const viewport = anchor.value?.ownerDocument?.documentElement?.clientWidth;
    if (!rect || !viewport) return;
    const width = Math.min(550, viewport - 32);
    const left = Math.max(16, Math.min(rect.left, viewport - width - 16));
    panelLeft.value = left - rect.left;
}
onMounted(() => {
    browserView = anchor.value?.ownerDocument?.defaultView;
    browserView?.addEventListener('resize', positionPanel);
    browserView?.addEventListener('scroll', positionPanel, true);
});
onUnmounted(() => {
    browserView?.removeEventListener('resize', positionPanel);
    browserView?.removeEventListener('scroll', positionPanel, true);
});
const activeSegment = ref(''), timeIndex = ref(0), timeBuffer = ref(''), timeError = ref('');
const timeControl = ref(null), timeList = ref(null), segmentButtons = ref({});
async function focusTimeList() {
    await nextTick();
    const element = Array.isArray(timeList.value) ? timeList.value[0] : timeList.value;
    element?.focus();
    element?.querySelector?.(`[id="${props.id}-${activeSegment.value}-${timeIndex.value}"]`)?.scrollIntoView?.({ block: 'nearest' });
}
async function toggleSegment(segment) {
    if (props.disabled) return;
    if (activeSegment.value === segment) { activeSegment.value = ''; return; }
    activeSegment.value = segment; timeBuffer.value = ''; timeError.value = '';
    timeIndex.value = Number(segment === 'hour' ? hour.value : minute.value);
    await focusTimeList();
}
async function commitSegment(value) {
    const segment = activeSegment.value;
    if (props.disabled || !['hour','minute'].includes(segment) || !/^\d{2}$/.test(value) || Number(value) > (segment === 'hour' ? 23 : 59)) return;
    if (segment === 'hour') hour.value = value; else minute.value = value;
    activeSegment.value = ''; timeBuffer.value = ''; timeError.value = '';
    await nextTick(); segmentButtons.value[segment]?.focus();
}
function leaveTimeControl(event) {
    if (event.relatedTarget && !timeControl.value?.contains?.(event.relatedTarget)) activeSegment.value = '';
}
async function segmentKey(event, segment) {
    if (props.disabled) return;
    if (event.key === 'Escape' && activeSegment.value) {
        event.preventDefault(); event.stopPropagation(); activeSegment.value = '';
        await nextTick(); segmentButtons.value[segment]?.focus(); return;
    }
    const digit = /^\d$/.test(event.key);
    if (!digit && !['ArrowUp','ArrowDown','Home','End','Enter'].includes(event.key)) {
        if (['-','.',','].includes(event.key)) { event.preventDefault(); timeError.value = 'Gunakan angka jam 00–23 atau menit 00–59.'; }
        return;
    }
    if (event.key === 'Enter' && !activeSegment.value) return; // Native button activation opens list.
    event.preventDefault(); event.stopPropagation();
    if (activeSegment.value !== segment) await toggleSegment(segment);
    const max = segment === 'hour' ? 23 : 59;
    if (digit) {
        const candidate = timeBuffer.value.length >= 2 ? event.key : timeBuffer.value + event.key;
        if (Number(candidate) > max) { timeError.value = segment === 'hour' ? 'Jam harus 00–23.' : 'Menit harus 00–59.'; timeBuffer.value = ''; return; }
        timeBuffer.value = candidate; timeIndex.value = Number(candidate); timeError.value = '';
    } else if (event.key === 'Enter') { if (timeError.value) return; await commitSegment(String(timeIndex.value).padStart(2,'0')); return; }
    else { timeBuffer.value = ''; timeError.value = ''; timeIndex.value = event.key === 'Home' ? 0 : event.key === 'End' ? max : Math.max(0, Math.min(max, timeIndex.value + (event.key === 'ArrowUp' ? -1 : 1))); }
    await focusTimeList();
}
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
watch(() => props.modelValue, openCalendar);
watch(() => props.resetKey, openCalendar);
function openCalendar() {
    activeSegment.value = ''; timeBuffer.value = ''; timeError.value = '';
    positionPanel();
    draftError.value = '';
    let valid = false;
    try { wibLocalToUtcIso(props.modelValue); valid = true; } catch { /* Invalid/empty values require an explicit calendar selection. */ }
    draftDate.value = valid ? props.modelValue.slice(0,10) : '';
    hour.value = valid ? props.modelValue.slice(11,13) : '00';
    minute.value = valid ? props.modelValue.slice(14,16) : '00';
    const date = parse(draftDate.value) ?? parse(today);
    year.value = date.y; month.value = date.m; mode.value = 'DATE';
}
function applyDateTime(close) {
    if (props.disabled || timeError.value) return;
    const value = `${draftDate.value}T${hour.value}:${minute.value}`;
    try { wibLocalToUtcIso(value); }
    catch (error) { draftError.value = error.message; return; }
    emit('update:modelValue', value);
    close(trigger.value?.$el ?? trigger.value);
}
function navigate(delta) {
    const index = year.value * 12 + month.value - 1 + delta;
    if (index < 1000*12 || !ceiling.value || index > ceiling.value.y*12+ceiling.value.m-1) return;
    year.value = Math.floor(index/12); month.value = index%12+1;
}
async function setMode(value) {
    mode.value = value;
    if (value === 'YEAR') yearStart.value = groupStart(year.value);
    await nextTick();
    if (value === 'DATE') dayButtons.value[Math.min(parse(draftDate.value)?.d ?? 1, lastDay.value)]?.focus();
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
function choose(day) {
    if (props.disabled || dayDisabled(day)) return;
    draftDate.value = iso(year.value,month.value,day);
    draftError.value = '';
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
.date-picker :deep(.date-panel) { position: absolute; top: calc(100% + 8px); left: 0; width: 550px; max-width: calc(100vw - 32px); z-index: 50; padding: 12px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 8px; box-shadow: 0 6px 18px #0f172a14; }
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
.datetime-time { display: flex; align-items: center; justify-content: center; gap: 4px; height: 44px; margin-top: 16px; border: 1px solid var(--color-control-border); border-radius: 5px; background: var(--color-surface); }
.datetime-time:focus-within { border: 2px solid var(--color-primary); }
.date-picker :deep(.time-segment-trigger:focus-visible) { outline: none; box-shadow: none; }
.time-segment { position: relative; }
.time-segment-trigger { width: 52px; height: 40px; border-radius: 4px; font-size: 22px; font-weight: 500; font-variant-numeric: tabular-nums; }
.time-segment-trigger:hover:not(:disabled) { background: var(--color-canvas); }
.time-colon { font-size: 20px; color: var(--color-text-muted); }
.time-options { position: absolute; top: calc(100% + 4px); left: 0; z-index: 60; width: 64px; max-height: 120px; overflow-y: auto; overscroll-behavior: contain; padding: 4px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); box-shadow: 0 3px 8px #0f172a0d; }
.time-options button { display: block; width: 100%; min-height: 30px; border-radius: 3px; font-size: var(--body-size); font-variant-numeric: tabular-nums; }
.time-options button[aria-selected="true"] { background: var(--color-primary); color: white; }
.time-options button.time-option-active { outline: 1px solid var(--color-primary); outline-offset: -1px; }
.time-options button:hover:not([aria-selected="true"]) { background: var(--color-surface-muted); }
.time-options:focus-visible { outline: 1px solid var(--color-primary); outline-offset: 1px; }
.datetime-apply { width: 100%; height: 40px; margin-top: 12px; border-radius: 5px; background: var(--color-primary); color: white; font-size: var(--secondary-size); font-weight: 500; }
.datetime-apply:hover:not(:disabled) { background: var(--color-primary-hover); }
.datetime-error { margin-top: 8px; font-size: var(--label-size); color: var(--color-danger); }
.datetime-calendar { min-width: 0; }
.datetime-side { display: flex; flex-direction: column; min-width: 0; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--color-border); }
.datetime-side-heading { display: flex; justify-content: space-between; align-items: center; font-size: var(--body-size); }
.datetime-side-heading strong { font-weight: 600; }
.datetime-side-heading span { color: var(--color-text-muted); font-size: var(--label-size); }
@media (min-width: 600px) {
    .date-picker :deep(.date-panel) { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 16px; }
    .datetime-side { margin-top: 0; padding-top: 0; padding-left: 16px; border-top: 0; border-left: 1px solid var(--color-border); }
    .datetime-apply { margin-top: auto; }
    .datetime-error { margin-bottom: 12px; }
}
</style>
