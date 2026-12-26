<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
const account = ref(null)
const label = ref('Account')
let revision = 0
async function checkAccount() {
  const request = ++revision
  try {
    const response = await fetch('/api/auth/me', {credentials: 'include', cache: 'no-store'})
    const result = response.ok ? await response.json() : {}
    if (request !== revision) return
    account.value = result.account
    label.value = account.value ? 'My account' : response.ok || response.status === 401 ? 'Sign in' : 'Account'
  } catch {
    if (request === revision) label.value = 'Account'
  }
}
onMounted(() => {
  checkAccount()
  window.addEventListener('pageshow', checkAccount)
  window.addEventListener('focus', checkAccount)
})
onUnmounted(() => {
  window.removeEventListener('pageshow', checkAccount)
  window.removeEventListener('focus', checkAccount)
})
const rituals = [
  ['Before', 'Choose the websites to block. Leave yourself a note and a link to the work you want to finish.'],
  ['During', 'When you drift, read your own words. One click takes you back to your work.'],
  ['After', 'See your completed sessions on a calendar. Send a friend a progress card without sharing your browsing history.']
]
const moment = ref(1)
const film = ref(null)
const video = ref(null)
const plans = [
  {name:'Seven-day trial', price:'$0', period:'', items:['Three sites · 60 minutes per session','One active session and one preset','Seven days of progress','Vigil Mode focus music']},
  {name:'Vigil Plus', price:'$4.99', period:' / month', items:['More sites within browser limits','Five concurrent sessions and recurring schedules','Full local history and distraction heatmap','Random playback from three tracks']}
]
const installOptions = [
  {
    name: 'Firefox',
    href: 'https://addons.mozilla.org/en-GB/firefox/addon/vigil-focus-with-intention/',
  },
]
</script>

<template>
  <div class="landing-shell" id="top">
    <div class="sky">
      <header class="site-header page-wrap">
        <a class="brand" href="#top"><img src="/vigil.svg" width="36" height="36" alt="">Vigil</a>
        <nav aria-label="Main"><a href="#how">How it works</a><a href="#pricing">Pricing</a><a href="#privacy">Privacy</a></nav>
        <a class="header-cta" href="/account">{{ label }} <span>↗</span></a>
      </header>
      <section class="hero page-wrap" id="install">
        <div class="hero-copy">
          <p class="eyebrow"><i></i> Website blocker for desktop</p>
          <h1>Stay with<br><em>what matters.</em></h1>
          <p>Choose the sites that pull you away. Set a timer. If you drift, Vigil brings you back to the work you meant to do.</p>
          <div class="actions">
            <a v-for="option in installOptions" :key="option.name" :href="option.href" target="_blank" rel="noopener noreferrer">Get for {{ option.name }} <span>↗</span></a>
          </div>
          <small>Seven days free from signup · No card required · Then $4.99/month to continue</small>
        </div>
        <button class="watch" @click="film.showModal()"><b>▶</b> Watch the film</button>
      </section>
    </div>
    <dialog ref="film" aria-label="Vigil film" @close="video.pause()" @click.self="film.close()">
      <button @click="film.close()">Close ×</button>
      <video ref="video" controls playsinline preload="none" poster="/vigil-promo-poster.png" src="/vigil-promo.mp4"></video>
    </dialog>
    <main>
      <section id="how" class="page-wrap practice">
        <div><p class="eyebrow">How it works</p><h2>A session <em>in three steps.</em></h2>
          <button v-for="([title,copy],i) in rituals" :key="title" :aria-pressed="moment===i" @click="moment=i">
            <span>0{{ i+1 }}</span>{{ ['Set your intention','Return to your task','See your progress'][i] }}
            <small v-if="moment===i">{{ copy }}</small>
          </button>
        </div>
        <article class="sample" :key="moment" aria-live="polite">
          <img src="/vigil.svg" width="46" height="46" alt="">
          <p class="eyebrow">{{ ['Session preview','A note from you','Session complete'][moment] }}</p>
          <strong>{{ ['Finish the last chapter', '“I want to know how this story ends.”', '50 minutes for my book'][moment] }}</strong>
          <small>{{ ['50 minutes · 3 sites paused','Back to my manuscript ↗','3 pauses · 2 returns'][moment] }}</small>
        </article>
      </section>
      <section id="pricing" class="page-wrap">
        <p class="eyebrow">Pricing</p><h2>Start with <em>seven days.</em></h2>
        <div class="plans">
          <article v-for="plan in plans" :key="plan.name">
            <h3>{{ plan.name }}</h3><strong>{{ plan.price }}</strong><small>{{ plan.period }}</small>
            <ul><li v-for="item in plan.items" :key="item">{{ item }}</li></ul>
            <a :href="plan.price==='$0'?'#install':'/account'">{{ plan.price==='$0'?'Get Vigil':account?.plan==='plus'?'Manage Plus':'Explore Plus' }} ↗</a>
          </article>
        </div>
        <details open><summary>Can I end a session early?</summary>
          <p>Active timers stay locked in Vigil. With Plus, you can pay to unlock one site across current sessions in this browser. Visits 2–5 cost $3 per unlock. From visit 6, it costs $1.40. Other sites stay blocked.</p>
        </details>
        <details><summary>What happens if Plus expires?</summary><p>After the original seven-day trial, blocking requires an active Plus subscription. Your sites remain saved.</p></details>
      </section>
      <section id="privacy" class="page-wrap">
        <p class="eyebrow">Privacy</p><h2>Your words <em>stay local.</em></h2>
        <p>Your notes, work links and progress stay in your browser. Vigil checks your plan online. For Plus unlocks it sends blocked domains, visit and session identifiers, deadlines and a browser installation ID to count visits and verify unlocks.</p>
        <a href="/privacy.html">Read the privacy policy ↗</a>
      </section>
    </main>
    <aside class="page-wrap more" aria-label="More from Pendia">
      <a target="_blank" rel="noopener noreferrer" href="https://balagan.live/">Where to relax ↗</a>
      <a target="_blank" rel="noopener noreferrer" href="https://zahari.ink/">Study crypto here ↗</a>
    </aside>
    <footer class="page-wrap"><a class="brand" href="#top"><img src="/vigil.svg" width="30" height="30" alt="">Vigil</a><a href="#install">Install Vigil ↑</a><a href="/account">Account</a></footer>
  </div>
</template>
