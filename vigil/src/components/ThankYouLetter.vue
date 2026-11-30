<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { mountLetter } from '../../shared/quill-letter.js'
import '../../shared/quill-letter.css'
const props = defineProps({ username: String, kind: String, month: Number, closeLabel: String })
const emit = defineEmits(['close'])
const container = ref(null)
let dispose
onMounted(() => { dispose = mountLetter(container.value, { ...props, onClose: () => emit('close') }) })
onUnmounted(() => dispose?.())
</script>
<template><section ref="container" aria-label="A thank-you letter from Vigil"></section></template>
