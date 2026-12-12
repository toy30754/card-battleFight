export function createAudio() {
  let ctx = null
  let muted = false

  function context() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return null
    if (!ctx) ctx = new AudioCtx()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    return ctx
  }

  function tone(c, { freq, dur = 0.12, type = 'sine', gain = 0.04, delay = 0, slide = 0 }) {
    const t = c.currentTime + delay
    const osc = c.createOscillator()
    const amp = c.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t + dur)
    amp.gain.setValueAtTime(gain, t)
    amp.gain.exponentialRampToValueAtTime(0.0008, t + dur)
    osc.connect(amp).connect(c.destination)
    osc.start(t)
    osc.stop(t + dur + 0.02)
  }

  function noise(c, dur, gain, delay = 0) {
    const t = c.currentTime + delay
    const length = Math.floor(c.sampleRate * dur)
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
    src.connect(filter).connect(amp).connect(c.destination)
    src.start(t)
    src.stop(t + dur)
  }

  function play(name) {
    if (muted) return
    const c = context()
    if (!c) return
    if (name === 'select') tone(c, { freq: 620, dur: 0.05, gain: 0.03 })
    if (name === 'confirm') {
      tone(c, { freq: 392, dur: 0.08, type: 'triangle', gain: 0.04 })
      tone(c, { freq: 523, dur: 0.12, type: 'triangle', gain: 0.04, delay: 0.07 })
    }
    if (name === 'hit') {
      noise(c, 0.12, 0.05)
      tone(c, { freq: 140, dur: 0.16, type: 'triangle', gain: 0.05, slide: 70 })
    }
    if (name === 'heal') {
      tone(c, { freq: 523, dur: 0.1, type: 'sine', gain: 0.035 })
      tone(c, { freq: 659, dur: 0.12, type: 'sine', gain: 0.035, delay: 0.08 })
      tone(c, { freq: 784, dur: 0.16, type: 'sine', gain: 0.03, delay: 0.16 })
    }
    if (name === 'reflect') tone(c, { freq: 880, dur: 0.09, type: 'square', gain: 0.02, slide: 1320 })
    if (name === 'seal') tone(c, { freq: 240, dur: 0.18, type: 'sine', gain: 0.04, slide: 140 })
    if (name === 'reveal') {
      ;[392, 494, 587, 784].forEach((freq, index) => {
        tone(c, { freq, dur: 0.18, type: 'triangle', gain: 0.04, delay: index * 0.09 })
      })
    }
    if (name === 'victory') {
      ;[523, 659, 784, 1046].forEach((freq, index) => {
        tone(c, { freq, dur: 0.16, type: 'triangle', gain: 0.04, delay: index * 0.1 })
      })
    }
    if (name === 'defeat') {
      ;[392, 349, 311, 262].forEach((freq, index) => {
        tone(c, { freq, dur: 0.18, type: 'sine', gain: 0.04, delay: index * 0.11 })
      })
    }
    if (name === 'draw') {
      tone(c, { freq: 440, dur: 0.16, type: 'triangle', gain: 0.035 })
      tone(c, { freq: 440, dur: 0.2, type: 'triangle', gain: 0.03, delay: 0.18 })
    }
  }

  return {
    get muted() {
      return muted
    },
    toggle() {
      muted = !muted
      if (!muted) context()
      return muted
    },
    play,
  }
}
