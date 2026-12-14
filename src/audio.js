/**
 * 預載音檔後用 AudioContext 播放。
 * 公開介面保留 muted、toggle()、play(name)。
 * 另補 playSequence、syncMusic、fadeSfx，供配樂與略過演出使用。
 * 循環曲（M01–M04）優先解碼 Ogg，失敗再退 MP3（舊版 iOS Safari 不解 Ogg）。
 * 音檔載入失敗時，音效退回原來的合成聲；配樂則安靜略過。
 */

import {
  MUSIC,
  MUSIC_GAIN,
  SFX,
  SFX_GAIN,
  isMusicCue,
  resolveCue,
} from './audio-cues.js'

const MUSIC_FADE = 0.8

export function createAudio() {
  let ctx = null
  let musicBus = null
  let sfxBus = null
  let muted = false
  let requested = null
  let playing = null
  let sfxEpoch = 0
  let decodePromise = null
  const buffers = new Map()
  const failed = new Set()
  const cache = new Map()
  const inflight = new Map()
  const voices = new Set()
  let queue = []

  function context() {
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!AudioCtx) return null
    if (!ctx) {
      ctx = new AudioCtx()
      musicBus = ctx.createGain()
      sfxBus = ctx.createGain()
      musicBus.connect(ctx.destination)
      sfxBus.connect(ctx.destination)
      const value = muted ? 0 : 1
      musicBus.gain.value = value
      sfxBus.gain.value = value
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    return ctx
  }

  function applyBusGain() {
    if (!ctx || !musicBus) return
    const now = ctx.currentTime
    const value = muted ? 0 : 1
    for (const bus of [musicBus, sfxBus]) {
      bus.gain.cancelScheduledValues(now)
      bus.gain.setValueAtTime(value, now)
    }
  }

  function fetchBuf(url) {
    if (!url) return Promise.resolve(null)
    if (cache.has(url)) return Promise.resolve(cache.get(url))
    if (inflight.has(url)) return inflight.get(url)
    const job = Promise.resolve()
      .then(() => fetch(url))
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status))
        return res.arrayBuffer()
      })
      .then((data) => {
        cache.set(url, data)
        inflight.delete(url)
        return data
      })
      .catch(() => {
        cache.set(url, null)
        inflight.delete(url)
        return null
      })
    inflight.set(url, job)
    return job
  }

  function preload() {
    const urls = []
    for (const item of Object.values(SFX)) urls.push(item.mp3)
    for (const item of Object.values(MUSIC)) {
      if (item.ogg) urls.push(item.ogg)
      if (item.mp3) urls.push(item.mp3)
    }
    return Promise.all(urls.map((url) => fetchBuf(url))).catch(() => {})
  }

  function decodeUrl(url) {
    if (!url || !ctx) return Promise.resolve(null)
    const data = cache.get(url)
    if (!data) return Promise.resolve(null)
    return ctx.decodeAudioData(data.slice(0)).then(
      (buffer) => {
        cache.delete(url)
        return buffer
      },
      () => {
        cache.delete(url)
        return null
      },
    )
  }

  async function decodeMusic(item) {
    const urls = [item.ogg, item.mp3].filter(Boolean)
    for (const url of urls) {
      const buffer = await decodeUrl(url)
      if (buffer) {
        for (const extra of urls) cache.delete(extra)
        return buffer
      }
    }
    return null
  }

  function flushQueue() {
    const now = typeof performance !== 'undefined' ? performance.now() : 0
    const pending = queue.filter((item) => item.epoch === sfxEpoch && now - item.at < 2000)
    queue = []
    if (muted) return
    for (const item of pending) {
      const buffer = buffers.get(item.id)
      if (buffer) startSfx(buffer, item)
      else if (failed.has(item.id)) synth(item.id, item.delay, item.rate)
    }
  }

  async function decodeAll() {
    await preload()
    if (!ctx) return
    await Promise.all(Object.keys(SFX).map(async (id) => {
      const buffer = await decodeUrl(SFX[id].mp3)
      if (buffer) buffers.set(id, buffer)
      else failed.add(id)
    }))
    flushQueue()
    for (const id of Object.keys(MUSIC)) {
      const buffer = await decodeMusic(MUSIC[id])
      if (buffer) buffers.set(id, buffer)
      else failed.add(id)
      if (requested === id) startDesired()
    }
  }

  function ensureDecoded() {
    if (!ctx || decodePromise) return
    decodePromise = decodeAll().catch(() => {})
  }

  function unlock() {
    if (!context()) return
    ensureDecoded()
  }

  function startDesired() {
    if (!ctx || !requested) return
    if (playing?.id === requested) return
    const buffer = buffers.get(requested)
    if (!buffer) return
    const now = ctx.currentTime
    if (playing) {
      const old = playing
      playing = null
      try {
        old.gain.gain.cancelScheduledValues(now)
        old.gain.gain.setValueAtTime(old.gain.gain.value, now)
        old.gain.gain.linearRampToValueAtTime(0.0001, now + MUSIC_FADE)
        old.source.stop(now + MUSIC_FADE + 0.02)
      } catch {
        // 已經停掉的來源不再處理。
      }
    }
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = Boolean(MUSIC[requested]?.loop)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(MUSIC_GAIN, now + MUSIC_FADE)
    source.connect(gain).connect(musicBus)
    source.start(now)
    const started = { id: requested, source, gain }
    playing = started
    source.onended = () => {
      if (playing === started) playing = null
    }
  }

  function syncMusic(id) {
    const track = resolveCue(id) || id
    if (!track || !isMusicCue(track) || track === requested) return
    requested = track
    unlock()
    startDesired()
  }

  function startSfx(buffer, { delay = 0, rate = 1 }) {
    const now = ctx.currentTime
    const at = now + Math.max(0, delay)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate > 0 ? rate : 1
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(SFX_GAIN, at)
    source.connect(gain).connect(sfxBus)
    source.start(at)
    const voice = { source, gain }
    voices.add(voice)
    source.onended = () => voices.delete(voice)
  }

  function tone(c, { freq, dur = 0.12, type = 'sine', gain = 0.04, delay = 0, slide = 0 }) {
    const t = c.currentTime + delay
    const osc = c.createOscillator()
    const amp = c.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(Math.max(40, freq), t)
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t + dur)
    amp.gain.setValueAtTime(gain, t)
    amp.gain.exponentialRampToValueAtTime(0.0008, t + dur)
    osc.connect(amp).connect(sfxBus || c.destination)
    osc.start(t)
    osc.stop(t + dur + 0.02)
  }

  function noise(c, dur, gain, delay = 0) {
    const t = c.currentTime + delay
    const length = Math.max(1, Math.floor(c.sampleRate * dur))
    const buffer = c.createBuffer(1, length, c.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length)
    const src = c.createBufferSource()
    src.buffer = buffer
    const filter = c.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 420
    const amp = c.createGain()
    amp.gain.setValueAtTime(gain, t)
    amp.gain.exponentialRampToValueAtTime(0.0008, t + dur)
    src.connect(filter).connect(amp).connect(sfxBus || c.destination)
    src.start(t)
    src.stop(t + dur)
  }

  function synth(id, delay = 0, rate = 1) {
    const c = ctx
    if (!c || muted) return
    const f = (freq) => Math.max(40, freq * (rate || 1))
    const chime = (freqs, step, dur, type, gain) => {
      freqs.forEach((freq, index) => {
        tone(c, { freq: f(freq), dur, type, gain, delay: delay + index * step })
      })
    }
    if (id === 'S01' || id === 'S03') tone(c, { freq: f(620), dur: 0.05, gain: 0.03, delay })
    else if (id === 'S04') tone(c, { freq: f(360), dur: 0.06, gain: 0.025, delay, slide: f(220) })
    else if (id === 'S05') tone(c, { freq: f(740), dur: 0.08, type: 'triangle', gain: 0.03, delay })
    else if (id === 'S06') {
      tone(c, { freq: f(392), dur: 0.08, type: 'triangle', gain: 0.04, delay })
      tone(c, { freq: f(523), dur: 0.12, type: 'triangle', gain: 0.04, delay: delay + 0.07 })
    } else if (id === 'S07') {
      noise(c, 0.08, 0.04, delay)
      tone(c, { freq: f(110), dur: 0.12, type: 'triangle', gain: 0.04, delay })
    } else if (id === 'S08' || id === 'S09' || id === 'S12' || id === 'S16') noise(c, 0.1, 0.04, delay)
    else if (id === 'S02' || id === 'S15' || id === 'S20' || id === 'S22' || id === 'S23') {
      noise(c, 0.12, 0.05, delay)
      tone(c, { freq: f(140), dur: 0.16, type: 'triangle', gain: 0.05, delay, slide: f(70) })
    } else if (id === 'S10' || id === 'S24') chime([523, 659, 784], 0.08, 0.12, 'sine', 0.03)
    else if (id === 'S11') noise(c, 0.08, 0.03, delay)
    else if (id === 'S13') chime([392, 494, 587, 784], 0.09, 0.18, 'triangle', 0.04)
    else if (id === 'S14' || id === 'S19') tone(c, { freq: f(880), dur: 0.07, type: 'triangle', gain: 0.03, delay, slide: f(440) })
    else if (id === 'S17') {
      tone(c, { freq: f(660), dur: 0.06, type: 'square', gain: 0.02, delay })
      tone(c, { freq: f(440), dur: 0.08, type: 'triangle', gain: 0.03, delay: delay + 0.05 })
    } else if (id === 'S18' || id === 'S27') chime([330, 440, 554], 0.07, 0.1, 'sine', 0.03)
    else if (id === 'S21') tone(c, { freq: f(980), dur: 0.09, type: 'square', gain: 0.02, delay, slide: f(620) })
    else if (id === 'S25' || id === 'S26') tone(c, { freq: f(240), dur: 0.18, type: 'sine', gain: 0.04, delay, slide: f(140) })
    else if (id === 'S28') noise(c, 0.14, 0.04, delay)
    else if (id === 'S29') tone(c, { freq: f(880), dur: 0.09, type: 'square', gain: 0.02, delay, slide: f(1320) })
    else tone(c, { freq: f(520), dur: 0.05, gain: 0.03, delay })
  }

  function play(name, opts = {}) {
    const id = resolveCue(name)
    if (!id) return
    if (isMusicCue(id)) {
      syncMusic(id)
      return
    }
    if (muted) return
    unlock()
    const delay = opts.delay || 0
    const rate = opts.rate || 1
    const buffer = buffers.get(id)
    if (buffer && ctx) {
      startSfx(buffer, { delay, rate })
      return
    }
    if (failed.has(id)) {
      synth(id, delay, rate)
      return
    }
    queue.push({
      id,
      delay,
      rate,
      epoch: sfxEpoch,
      at: typeof performance !== 'undefined' ? performance.now() : 0,
    })
  }

  function playSequence(names, { delay = 0, gap = 0.12 } = {}) {
    if (!names) return
    names.forEach((name, index) => {
      if (name) play(name, { delay: delay + index * gap })
    })
  }

  function fadeSfx(seconds = 0.09) {
    sfxEpoch += 1
    queue = []
    if (!ctx) return
    const now = ctx.currentTime
    const dur = Math.max(0.02, seconds)
    for (const voice of voices) {
      try {
        voice.gain.gain.cancelScheduledValues(now)
        voice.gain.gain.setValueAtTime(voice.gain.gain.value, now)
        voice.gain.gain.linearRampToValueAtTime(0.0001, now + dur)
        voice.source.stop(now + dur + 0.02)
      } catch {
        // 略過時來源可能已經結束。
      }
    }
    voices.clear()
  }

  if (typeof fetch === 'function') preload()

  return {
    get muted() {
      return muted
    },
    toggle() {
      muted = !muted
      if (muted) fadeSfx(0.04)
      if (ctx) applyBusGain()
      else if (!muted) unlock()
      return muted
    },
    play,
    playSequence,
    syncMusic,
    fadeSfx,
  }
}
