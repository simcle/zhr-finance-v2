
<template>
    <Listbox
        :model-value="modelValue"
        :disabled="disabled"
        v-slot="{ open }"
        @update:model-value="emit('update:modelValue', $event)"
    >
        <div class="app-select relative min-w-0">
            <ListboxLabel
                class="app-select-label mb-2 block text-xs font-medium text-slate-600"
            >
                {{ label }}
            </ListboxLabel>

            <ListboxButton
                class="app-select-trigger flex h-10 w-full items-center justify-between gap-3 rounded-sm border border-slate-300 bg-white px-3 text-left text-sm text-slate-700 outline-none transition-colors hover:border-slate-400 focus-visible:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400"
            >
                <span
                    class="app-select-value min-w-0 truncate"
                    :class="{ 'app-select-placeholder': !selectedOption && !disabled }"
                >
                    {{ selectedLabel }}
                </span>

                <ChevronDown
                    :size="16"
                    class="shrink-0 text-slate-500 transition-transform duration-150"
                    :class="{ 'rotate-180': open }"
                />
            </ListboxButton>

            <Transition
                enter-active-class="transition duration-100 ease-out"
                enter-from-class="opacity-0 -translate-y-1"
                enter-to-class="opacity-100 translate-y-0"
                leave-active-class="transition duration-75 ease-in"
                leave-from-class="opacity-100 translate-y-0"
                leave-to-class="opacity-0 -translate-y-1"
            >
                <ListboxOptions
                    class="app-select-menu absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-auto rounded-sm border border-slate-200 bg-white p-1 shadow-lg outline-none"
                >
                    <ListboxOption
                        v-for="option in options"
                        :key="option.value"
                        :value="option.value"
                        as="template"
                        v-slot="{ active, selected }"
                    >
                        <li
                            class="flex cursor-pointer select-none items-center justify-between gap-3 rounded-sm px-3 py-2.5 text-sm"
                            :class="
                                active
                                    ? 'bg-slate-100 text-slate-900'
                                    : 'text-slate-700'
                            "
                        >
                            <span
                                class="truncate"
                                :class="{
                                    'font-medium': selected
                                }"
                            >
                                {{ option.label }}
                            </span>

                            <Check
                                v-if="selected"
                                :size="16"
                                class="shrink-0 text-blue-600"
                            />
                        </li>
                    </ListboxOption>
                </ListboxOptions>
            </Transition>
        </div>
    </Listbox>
</template>

<script setup>
import { computed } from 'vue';

import {
    Listbox,
    ListboxLabel,
    ListboxButton,
    ListboxOptions,
    ListboxOption
} from '@headlessui/vue';

import {
    Check,
    ChevronDown
} from 'lucide-vue-next';

const props = defineProps({
    placeholder: {
        type: String,
        default: 'Select option'
    },
    modelValue: {
        type: String,
        required: true
    },
    label: {
        type: String,
        required: true
    },
    options: {
        type: Array,
        required: true
    },
    disabled: {
        type: Boolean,
        default: false
    }
});

const emit = defineEmits([
    'update:modelValue'
]);

const selectedOption = computed(() => props.options.find(
    (option) => option.value === props.modelValue
));

const selectedLabel = computed(() => selectedOption.value?.label ?? props.placeholder);
</script>

<style scoped>
/* Opt-in presentation tokens preserve existing transaction form dimensions/styles. */
.app-select :deep(.app-select-trigger), .app-select :deep(.app-select-menu) { border-radius: var(--app-select-radius, var(--radius-sm)); }
.app-select :deep(.app-select-label) { margin-bottom: var(--app-select-label-gap, 8px); }
.app-select :deep(.app-select-menu) { box-shadow: var(--app-select-menu-shadow, var(--shadow-lg)); }
.app-select li { border-radius: var(--app-select-radius, var(--radius-sm)); padding-block: var(--app-select-option-padding, 10px); }
/* A missing option is a presentation placeholder, not a selected value.
   Disabled values inherit the existing disabled button color instead. */
.app-select-placeholder { color: var(--color-text-muted); font-size: var(--secondary-size); font-weight: 400; }
</style>
