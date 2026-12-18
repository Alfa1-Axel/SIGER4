// Sonido y vibración de Alertas Regionales, hechos con Web Audio (sin archivos de audio).
//
// Lo que esto SÍ hace: con la aplicación abierta y el sonido habilitado, la alerta roja suena como una sirena (dos tonos
// alternados, más grave y más largo) y la amarilla como dos pitidos agudos cada pocos segundos: los dos suenan distinto a
// cualquier otra notificación de SIGER4.
// Nada de esto puede impedir ni demorar una confirmación: cualquier falla del audio o de la vibración (contexto cerrado, navegador que
// no la permite) se absorbe acá y la pantalla sigue funcionando. Con la aplicación en segundo plano el sonido se detiene (lo pone el
// sistema con la notificación push) y se retoma al volver, si la alerta sigue sin confirmar.
//
// Lo que NO hace ni promete (límites de una PWA): el navegador solo deja sonar después de que la persona tocó la pantalla al
// menos una vez en la sesión; no pasa por encima del modo silencio ni de "No molestar"; no cambia el volumen del aparato (suena por
// el volumen de multimedia); con la aplicación cerrada o en segundo plano el sonido lo pone el sistema para la notificación push,
// no esta función.
//
// Es un complemento: la persona puede apagarlo en Mi perfil y ajustes (opción propia, guardada en este aparato) y nunca condiciona
// ni demora la confirmación. Con "reducir movimiento" activado en el aparato, la vibración no se repite en bucle: se hace una vez al
// aparecer la alerta.

type AlertSoundLevel = 'amarilla' | 'roja'

// Opción propia del sonido dentro de la aplicación (no del sistema): por defecto encendido.
const SOUND_OPTION_KEY = 'siger4-alert-sound'
export const ALERT_SOUND_OPTION_EVENT = 'siger4-alert-sound-option'

export function isAlertSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_OPTION_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setAlertSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_OPTION_KEY, enabled ? 'on' : 'off')
  } catch {
    // sin almacenamiento: la opción vale solo hasta recargar
  }
  if (!enabled) stopAlertSound()
  try {
    window.dispatchEvent(new Event(ALERT_SOUND_OPTION_EVENT))
  } catch {
    // ignorar
  }
}

// La vibración repetida sigue la misma regla que el movimiento: se apaga con el interruptor «Animaciones» o con «reducir movimiento»
// del sistema (el sonido y la primera vibración de una alerta no se apagan nunca por esto).
function prefersReducedMotion(): boolean {
  return !motionActive()
}

import { motionActive } from './motionPref'

let context: AudioContext | null = null
let timer: number | null = null
let playing: AlertSoundLevel | null = null

function getContext(): AudioContext | null {
  if (context) return context
  const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined
  if (!Ctor) return null
  try {
    context = new Ctor()
  } catch {
    context = null
  }
  return context
}

// Se llama desde un toque o una tecla de la persona (el navegador lo exige). Seguro de llamar muchas veces.
export function unlockAlertAudio(): void {
  try {
    const ctx = getContext()
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  } catch {
    // sin audio: la confirmación no depende de él
  }
}

export function isAlertAudioReady(): boolean {
  return context !== null && context.state === 'running'
}

function beep(ctx: AudioContext, frequency: number, startIn: number, duration: number, type: 'sine' | 'sawtooth', volume: number) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  const start = ctx.currentTime + startIn
  osc.type = type
  osc.frequency.setValueAtTime(frequency, start)
  // Subida y bajada cortas: sin clics al empezar ni al terminar.
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02)
  gain.gain.setValueAtTime(volume, start + Math.max(0.03, duration - 0.04))
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  osc.connect(gain).connect(ctx.destination)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

function vibrate(pattern: number | number[]) {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern)
  } catch {
    // el navegador no la permite
  }
}

function cycle(level: AlertSoundLevel, first: boolean) {
  try {
    playCycle(level, first)
  } catch {
    // un fallo de audio nunca rompe la pantalla
  }
}

function playCycle(level: AlertSoundLevel, first: boolean) {
  // La vibración va aparte del sonido: se hace aunque el audio no esté habilitado, salvo que el aparato pida reducir el movimiento
  // (entonces una sola vez, al aparecer la alerta).
  if (first || !prefersReducedMotion()) vibrate(level === 'roja' ? [700, 200, 700, 200, 700] : [400, 150, 400])
  if (!isAlertSoundEnabled()) return
  const ctx = getContext()
  if (!ctx || ctx.state !== 'running') return
  if (level === 'roja') {
    // Sirena: 960 Hz / 640 Hz, cuatro tonos de 0,35 s cada 1,6 s.
    for (let i = 0; i < 4; i += 1) beep(ctx, i % 2 === 0 ? 960 : 640, i * 0.38, 0.36, 'sawtooth', 0.22)
  } else {
    // Dos pitidos agudos cada 3 segundos.
    beep(ctx, 1320, 0, 0.18, 'sine', 0.2)
    beep(ctx, 1320, 0.28, 0.18, 'sine', 0.2)
  }
}

function clearTimer() {
  if (timer !== null) window.clearInterval(timer)
  timer = null
}

function runTimer(level: AlertSoundLevel) {
  clearTimer()
  cycle(level, true)
  timer = window.setInterval(() => cycle(level, false), level === 'roja' ? 1600 : 3000)
}

// En segundo plano se calla (y deja de vibrar); al volver a la aplicación, si la alerta sigue ahí, retoma.
let watching = false
function onVisibility() {
  if (document.visibilityState === 'hidden') {
    clearTimer()
    vibrate(0)
  } else if (playing && timer === null) {
    runTimer(playing)
  }
}

export function startAlertSound(level: AlertSoundLevel): void {
  try {
    if (playing === level && timer !== null) return
    stopAlertSound()
    playing = level
    if (!watching && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
      watching = true
    }
    if (document.visibilityState === 'hidden') return
    runTimer(level)
  } catch {
    // sin sonido: la alerta se atiende igual
  }
}

export function stopAlertSound(): void {
  clearTimer()
  playing = null
  vibrate(0)
}

// Tono corto de "listo" (confirmaste la recepción, enviaste la ficha).
export function playDoneTone(): void {
  try {
    if (!isAlertSoundEnabled()) return
    const ctx = getContext()
    if (!ctx || ctx.state !== 'running') return
    beep(ctx, 660, 0, 0.12, 'sine', 0.15)
    beep(ctx, 880, 0.14, 0.18, 'sine', 0.15)
  } catch {
    // sin tono: no importa
  }
}
