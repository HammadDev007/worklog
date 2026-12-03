interface PlayPayload {
  sound: string
  volume: number
  maxMinutes: number
}

let context: AudioContext | null = null
let master: GainNode | null = null
let patternTimer: number | null = null
let current: PlayPayload | null = null
let active: Array<OscillatorNode | AudioBufferSourceNode> = []

function ensureContext(): AudioContext {
  if (!context) {
    context = new AudioContext()
  }
  if (context.state === 'suspended') void context.resume()
  return context
}

function setMaster(volume: number): GainNode {
  const ctx = ensureContext()
  if (!master) {
    master = ctx.createGain()
    master.connect(ctx.destination)
  }
  master.gain.cancelScheduledValues(ctx.currentTime)
  master.gain.setValueAtTime(Math.max(0, Math.min(1, volume / 100)) * 0.55, ctx.currentTime)
  return master
}

function tone(freq: number, offset: number, duration: number, type: OscillatorType, peak = 0.5): void {
  if (!context || !master) return
  const start = context.currentTime + offset
  const osc = context.createOscillator()
  const gain = context.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  osc.connect(gain)
  gain.connect(master)
  osc.start(start)
  osc.stop(start + duration + 0.05)
  active.push(osc)
}

function playPattern(sound: string): void {
  if (!context) return
  if (sound === 'bell') {
    tone(659.25, 0, 1.1, 'triangle', 0.32)
    tone(1318.5, 0.02, 0.7, 'sine', 0.14)
  } else if (sound === 'pulse') {
    tone(523.25, 0, 0.16, 'square', 0.16)
    tone(659.25, 0.22, 0.16, 'square', 0.16)
    tone(783.99, 0.44, 0.2, 'square', 0.16)
  } else {
    tone(880, 0, 1.4, 'sine', 0.3)
    tone(1174.66, 0.16, 1.2, 'sine', 0.2)
    tone(1760, 0.3, 0.9, 'sine', 0.08)
  }
}

function stopAll(): void {
  if (patternTimer !== null) {
    window.clearInterval(patternTimer)
    patternTimer = null
  }
  for (const node of active) {
    try {
      node.stop()
    } catch {
      /* already stopped */
    }
  }
  active = []
  if (master && context) {
    master.gain.cancelScheduledValues(context.currentTime)
    master.gain.setValueAtTime(0.0001, context.currentTime)
  }
}

function play(payload: PlayPayload): void {
  stopAll()
  current = payload
  ensureContext()
  setMaster(payload.volume)
  playPattern(payload.sound)
  const interval = payload.sound === 'pulse' ? 1600 : 2400
  patternTimer = window.setInterval(() => playPattern(payload.sound), interval)
}

window.worklog.onAudioPlay((payload) => {
  play(payload)
})

window.worklog.onAudioStop(() => {
  current = null
  stopAll()
})

window.addEventListener('beforeunload', () => {
  stopAll()
  void current
})
