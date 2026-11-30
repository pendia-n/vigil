<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import ThankYouLetter from '../components/ThankYouLetter.vue'
const router = useRouter()
function leaveLetter() {
  if (receipt.value?.kind === 'unlock') location.assign('/unlock-result.html')
  else router.push('/account')
}
const receipt = ref(null)
const status = ref('Confirming your payment…')
const failed = ref(false)
let timer
let disposed = false
let attempts = 0
const sessionId = new URLSearchParams(location.search).get('session_id')
async function verify() {
  clearTimeout(timer)
  if (!sessionId) { status.value = 'Open your account to check your purchase.'; failed.value = true; return }
  try {
    const response = await fetch('/api/payment-receipt', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({sessionId}), cache:'no-store'})
    const result = await response.json()
    if (disposed) return
    if (!response.ok) throw new Error(result.error || 'Payment confirmation is temporarily unavailable.')
    if (result.confirmed) { receipt.value = result; return }
    if (result.status === 'expired' || result.status === 'inactive') { status.value = 'This payment does not have an active purchase. Check your account or return to your blocked tab.'; failed.value = true; return }
    status.value = 'We are waiting for payment confirmation. This usually takes a moment.'
    if (++attempts < 12) timer = setTimeout(verify, 2500)
    else { status.value = 'Payment is still being verified. You can check again or visit your account.'; failed.value = true }
  } catch (error) {
    if (!disposed) { status.value = error.message; failed.value = true }
  }
}
onMounted(verify)
onUnmounted(() => { disposed = true; clearTimeout(timer) })
</script>
<template>
  <main class="thanks-page">
    <ThankYouLetter v-if="receipt" :username="receipt.username" :kind="receipt.kind" :close-label="receipt.kind === 'unlock' ? 'Return to my blocked tab' : 'Go to my account'" @close="leaveLetter" />
    <section v-else class="receipt-status" role="status"><a href="/">VIGIL</a><h1>{{ status }}</h1><p v-if="!failed">Your letter will appear after your payment is confirmed.</p><button v-if="failed && sessionId" @click="failed = false; attempts = 0; verify()">Check payment again</button><a v-if="failed" href="/account">Go to my account</a></section>
  </main>
</template>
<style scoped>
.thanks-page{min-height:100vh;padding:36px 20px 52px;background:radial-gradient(ellipse at 12% 10%,#693d6150,transparent 50%),radial-gradient(ellipse at 90% 90%,#42406455,transparent 50%),#16131e}
.receipt-status{max-width:620px;margin:18vh auto;text-align:center;color:#f8edf4;font:16px/1.6 system-ui}.receipt-status h1{font:400 32px/1.25 Georgia,serif}.receipt-status a{display:inline-block;color:#e7b5d5;margin:16px}.receipt-status button{padding:12px 22px;border:0;border-radius:24px;background:#f3d2e6;color:#2f2031;cursor:pointer}
</style>
