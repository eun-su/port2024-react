import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const VERSION = '1.8'
const SETTINGS_KEY = 'eventBgmSettings18'
const KEYMAP_KEY = 'eventBgmKeymap18'
const QUICK_SEC = 1.5

const DEFAULT_SETTINGS = {
  fadeOutSec: 1.5,
  fadeOutTarget: 5,
  fadeInSec: 1.5,
  fadeInTarget: 20,
  autoFadeSec: 1.5,
  resumeVolume: 10,
  playbackMode: 'single',
}

const DEFAULT_KEYMAP = {
  play: 'Equal',
  pause: 'Minus',
  stop: 'Backslash',
  prev: 'Comma',
  next: 'Period',
  replay: 'Slash',
  fadeOut: 'BracketLeft',
  fadeIn: 'BracketRight',
}

const ACTION_LABELS = {
  play: '재생',
  pause: '일시정지 (자동 Fade)',
  stop: '정지 (자동 Fade)',
  prev: '이전곡',
  next: '다음곡',
  replay: '다시 재생',
  fadeOut: 'Fade Out',
  fadeIn: 'Fade In',
}

const clone = (value) => JSON.parse(JSON.stringify(value))
const makeId = () => globalThis.crypto?.randomUUID?.() || `track-${Date.now()}-${Math.random().toString(36).slice(2)}`
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function loadLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback, ...JSON.parse(raw) } : clone(fallback)
  } catch {
    return clone(fallback)
  }
}

function sameObject(a, b) {
  const aKeys = Object.keys(a).sort()
  const bKeys = Object.keys(b).sort()
  return aKeys.length === bKeys.length && aKeys.every((key, i) => key === bKeys[i] && a[key] === b[key])
}

function formatTime(sec) {
  if (!Number.isFinite(sec)) return '00:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function prettyKey(code) {
  const map = {
    BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '-', Backslash: '\\',
    Comma: ',', Period: '.', Slash: '/', Space: 'Space', ArrowLeft: '←', ArrowRight: '→',
    ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Enter: 'Enter',
  }
  if (map[code]) return map[code]
  if (code?.startsWith('Key')) return code.slice(3)
  if (code?.startsWith('Digit')) return code.slice(5)
  if (code?.startsWith('Numpad')) return `Num ${code.slice(6)}`
  return code || '-'
}

export default function App() {
  const deckARef = useRef(null)
  const deckBRef = useRef(null)
  const activeDeckRef = useRef('A')
  const fadeFrameRef = useRef(null)
  const transitionResolveRef = useRef(null)
  const fileInputRef = useRef(null)
  const draggedIndexRef = useRef(null)
  const switchingRef = useRef(false)

  // Single-slot command queue:
  // while one transition is running, remember only the FIRST next command.
  // any additional input during the same transition window is ignored.
  const commandBusyRef = useRef(false)
  const queuedCommandRef = useRef(null)
  const commandExecutorsRef = useRef({})
  const executeCommandRef = useRef(null)

  const tracksRef = useRef([])
  const currentIndexRef = useRef(-1)
  const selectedIndexRef = useRef(-1)
  const isPlayingRef = useRef(false)
  const settingsRef = useRef(null)
  const savedSettingsRef = useRef(null)

  const loadedSettings = useMemo(() => loadLocal(SETTINGS_KEY, DEFAULT_SETTINGS), [])
  const loadedKeymap = useMemo(() => loadLocal(KEYMAP_KEY, DEFAULT_KEYMAP), [])

  // Current-track-only volume memory.
  // - Same track Pause/Stop -> Play: restore this track's last commanded volume.
  // - When changing to another track: reset to the SAVED global resumeVolume.
  const trackLastVolumeRef = useRef(
    clamp(loadedSettings.resumeVolume ?? DEFAULT_SETTINGS.resumeVolume, 0, 100),
  )

  const [tracks, setTracks] = useState([])
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const [isPlaying, setIsPlaying] = useState(false)
  const [settings, setSettings] = useState(loadedSettings)
  const [savedSettings, setSavedSettings] = useState(loadedSettings)
  const [keymap, setKeymap] = useState(loadedKeymap)
  const [savedKeymap, setSavedKeymap] = useState(loadedKeymap)
  const [bindingAction, setBindingAction] = useState(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [liveVolume, setLiveVolumeState] = useState(clamp(loadedSettings.resumeVolume ?? 10, 0, 100))
  const [dragOverIndex, setDragOverIndex] = useState(null)
  const [commandStatus, setCommandStatus] = useState({ busy: false, current: '', queued: '' })

  tracksRef.current = tracks
  currentIndexRef.current = currentIndex
  selectedIndexRef.current = selectedIndex
  isPlayingRef.current = isPlaying
  settingsRef.current = settings
  savedSettingsRef.current = savedSettings

  const currentTrack = currentIndex >= 0 ? tracks[currentIndex] : null
  const dirty = useMemo(
    () => !sameObject(settings, savedSettings) || !sameObject(keymap, savedKeymap),
    [settings, savedSettings, keymap, savedKeymap],
  )

  const playbackMode = ['single', 'repeat', 'all'].includes(settings.playbackMode)
    ? settings.playbackMode
    : 'single'

  const setCurrentIndexSync = useCallback((value) => {
    currentIndexRef.current = value
    setCurrentIndex(value)
  }, [])

  const setSelectedIndexSync = useCallback((value) => {
    selectedIndexRef.current = value
    setSelectedIndex(value)
  }, [])

  const setIsPlayingSync = useCallback((value) => {
    isPlayingRef.current = value
    setIsPlaying(value)
  }, [])

  const setSettingsSync = useCallback((updater) => {
    setSettings((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      settingsRef.current = next
      return next
    })
  }, [])

  const setPlaybackMode = useCallback((mode) => {
    if (!['single', 'repeat', 'all'].includes(mode)) return
    setSettingsSync((prev) => ({ ...prev, playbackMode: mode }))
  }, [setSettingsSync])

  const getDeck = useCallback((name) => (name === 'A' ? deckARef.current : deckBRef.current), [])
  const getActiveAudio = useCallback(() => getDeck(activeDeckRef.current), [getDeck])
  const getStandbyAudio = useCallback(() => getDeck(activeDeckRef.current === 'A' ? 'B' : 'A'), [getDeck])

  const getSavedResumeVolume = useCallback(() => {
    return clamp(Number(savedSettingsRef.current?.resumeVolume ?? DEFAULT_SETTINGS.resumeVolume), 0, 100)
  }, [])

  useEffect(() => {
    const a = deckARef.current
    const b = deckBRef.current
    if (a) a.volume = 0
    if (b) b.volume = 0
    const savedResume = getSavedResumeVolume()
    trackLastVolumeRef.current = savedResume
    setLiveVolumeState(savedResume)
  }, [getSavedResumeVolume])

  const abortTransition = useCallback(() => {
    if (fadeFrameRef.current) {
      cancelAnimationFrame(fadeFrameRef.current)
      fadeFrameRef.current = null
    }
    if (transitionResolveRef.current) {
      const resolve = transitionResolveRef.current
      transitionResolveRef.current = null
      resolve()
    }
  }, [])

  useEffect(() => () => abortTransition(), [abortTransition])

  const saveConfig = useCallback(() => {
    try {
      const normalized = {
        ...settingsRef.current,
        fadeOutSec: Math.max(0.1, Number(settingsRef.current.fadeOutSec) || DEFAULT_SETTINGS.fadeOutSec),
        fadeOutTarget: clamp(Number(settingsRef.current.fadeOutTarget), 0, 100),
        fadeInSec: Math.max(0.1, Number(settingsRef.current.fadeInSec) || DEFAULT_SETTINGS.fadeInSec),
        fadeInTarget: clamp(Number(settingsRef.current.fadeInTarget), 0, 100),
        autoFadeSec: Math.max(0, Number(settingsRef.current.autoFadeSec) || 0),
        resumeVolume: clamp(Number(settingsRef.current.resumeVolume), 0, 100),
      }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalized))
      localStorage.setItem(KEYMAP_KEY, JSON.stringify(keymap))
      settingsRef.current = normalized
      savedSettingsRef.current = clone(normalized)
      setSettings(normalized)
      setSavedSettings(clone(normalized))
      setSavedKeymap(clone(keymap))
    } catch (error) {
      console.warn('[BGM Controller] Save failed:', error)
    }
  }, [keymap])

  const setLiveVolume = useCallback((percent) => {
    if (commandBusyRef.current) return
    const audio = getActiveAudio()
    const value = clamp(Number(percent) || 0, 0, 100)
    if (audio) audio.volume = value / 100
    if (currentIndexRef.current >= 0) {
      trackLastVolumeRef.current = value
    }
    setLiveVolumeState(value)
  }, [getActiveAudio])

  const animateAudio = useCallback((audio, targetPercent, seconds, onFrame) => new Promise((resolve) => {
    if (!audio) {
      resolve()
      return
    }

    const target = clamp(Number(targetPercent) || 0, 0, 100) / 100
    const start = clamp(audio.volume, 0, 1)
    const sec = Math.max(0, Number(seconds) || 0)

    if (sec === 0 || Math.abs(target - start) < 0.0001) {
      audio.volume = target
      onFrame?.(target * 100)
      resolve()
      return
    }

    const started = performance.now()
    const total = sec * 1000
    transitionResolveRef.current = resolve

    const tick = (now) => {
      const t = Math.min(1, (now - started) / total)
      const eased = t * t * (3 - 2 * t)
      audio.volume = clamp(start + (target - start) * eased, 0, 1)
      onFrame?.(audio.volume * 100)

      if (t < 1) {
        fadeFrameRef.current = requestAnimationFrame(tick)
      } else {
        fadeFrameRef.current = null
        transitionResolveRef.current = null
        audio.volume = target
        onFrame?.(target * 100)
        resolve()
      }
    }

    fadeFrameRef.current = requestAnimationFrame(tick)
  }), [])

  const animateActiveTo = useCallback(async (targetPercent, seconds) => {
    const audio = getActiveAudio()
    if (!audio) return
    await animateAudio(audio, targetPercent, seconds, (percent) => {
      setLiveVolumeState(clamp(percent, 0, 100))
    })
    setLiveVolumeState(clamp(Number(targetPercent) || 0, 0, 100))
  }, [getActiveAudio, animateAudio])

  const executeCrossfadeToTrack = useCallback(async (index, forcedTarget = null) => {
    const currentTracks = tracksRef.current
    if (switchingRef.current || !currentTracks[index]) return

    const oldAudio = getActiveAudio()
    const newAudio = getStandbyAudio()
    if (!oldAudio || !newAudio) return

    setSelectedIndexSync(index)
    if (index === currentIndexRef.current && isPlayingRef.current && !oldAudio.paused) return

    switchingRef.current = true

    const oldWasPlaying = isPlayingRef.current && !oldAudio.paused
    const sameTrack = index === currentIndexRef.current
    const targetPercent = forcedTarget !== null
      ? clamp(Number(forcedTarget), 0, 100)
      : sameTrack
        ? clamp(Number(trackLastVolumeRef.current ?? getSavedResumeVolume()), 0, 100)
        : getSavedResumeVolume()

    newAudio.pause()
    newAudio.src = currentTracks[index].url
    newAudio.currentTime = 0
    newAudio.volume = 0
    newAudio.load()

    try {
      const playPromise = newAudio.play()
      if (playPromise) await playPromise
    } catch (error) {
      switchingRef.current = false
      console.warn('[BGM Controller] New track play() failed:', error)
      return
    }

    const oldStart = oldWasPlaying ? oldAudio.volume : 0
    const newTarget = targetPercent / 100
    const started = performance.now()
    const total = QUICK_SEC * 1000

    await new Promise((resolve) => {
      transitionResolveRef.current = resolve
      const tick = (now) => {
        const t = Math.min(1, (now - started) / total)
        const eased = t * t * (3 - 2 * t)
        oldAudio.volume = clamp(oldStart * (1 - eased), 0, 1)
        newAudio.volume = clamp(newTarget * eased, 0, 1)
        setLiveVolumeState(Math.max(oldAudio.volume, newAudio.volume) * 100)

        if (t < 1) {
          fadeFrameRef.current = requestAnimationFrame(tick)
        } else {
          fadeFrameRef.current = null
          transitionResolveRef.current = null
          newAudio.volume = newTarget
          resolve()
        }
      }
      fadeFrameRef.current = requestAnimationFrame(tick)
    })

    oldAudio.pause()
    oldAudio.volume = 0
    activeDeckRef.current = activeDeckRef.current === 'A' ? 'B' : 'A'
    setCurrentIndexSync(index)
    setSelectedIndexSync(index)
    setIsPlayingSync(true)
    setCurrentTime(newAudio.currentTime || 0)
    setDuration(Number.isFinite(newAudio.duration) ? newAudio.duration : 0)
    trackLastVolumeRef.current = targetPercent
    setLiveVolumeState(targetPercent)
    switchingRef.current = false
  }, [getActiveAudio, getStandbyAudio, getSavedResumeVolume, setCurrentIndexSync, setSelectedIndexSync, setIsPlayingSync])

  const addFiles = useCallback((files) => {
    const incoming = [...files]
      .filter((file) => file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko-KR', { numeric: true, sensitivity: 'base' }))
      .map((file) => ({ id: makeId(), file, url: URL.createObjectURL(file) }))

    if (!incoming.length) return
    setTracks((prev) => {
      const next = [...prev, ...incoming]
      tracksRef.current = next
      if (!prev.length) setSelectedIndexSync(0)
      return next
    })
  }, [setSelectedIndexSync])

  const executePlay = useCallback(async () => {
    let index = currentIndexRef.current
    if (index < 0) {
      index = selectedIndexRef.current >= 0 ? selectedIndexRef.current : (tracksRef.current.length ? 0 : -1)
      if (index >= 0) await executeCrossfadeToTrack(index, getSavedResumeVolume())
      return
    }

    const audio = getActiveAudio()
    if (!audio) return
    const target = clamp(
      Number(trackLastVolumeRef.current ?? getSavedResumeVolume()),
      0,
      100,
    )

    try {
      if (audio.paused) {
        const promise = audio.play()
        if (promise) await promise
      }
      setIsPlayingSync(true)
      await animateActiveTo(target, QUICK_SEC)
    } catch (error) {
      console.warn('[BGM Controller] Play failed:', error)
    }
  }, [executeCrossfadeToTrack, getSavedResumeVolume, getActiveAudio, setIsPlayingSync, animateActiveTo])

  const executePause = useCallback(async () => {
    const audio = getActiveAudio()
    if (!audio || audio.paused) return
    await animateActiveTo(0, settingsRef.current.autoFadeSec)
    audio.pause()
    setIsPlayingSync(false)
    // IMPORTANT: Pause does NOT overwrite configured/saved resumeVolume.
  }, [getActiveAudio, animateActiveTo, setIsPlayingSync])

  const executeStop = useCallback(async () => {
    const audio = getActiveAudio()
    if (!audio || currentIndexRef.current < 0) return
    await animateActiveTo(0, settingsRef.current.autoFadeSec)
    audio.pause()
    audio.currentTime = 0
    setCurrentTime(0)
    setIsPlayingSync(false)
    // IMPORTANT: Stop does NOT overwrite configured/saved resumeVolume.
  }, [getActiveAudio, animateActiveTo, setIsPlayingSync])

  const executeReplay = useCallback(async () => {
    const audio = getActiveAudio()
    if (!audio || currentIndexRef.current < 0) return
    audio.currentTime = 0
    const target = clamp(
      Number(trackLastVolumeRef.current ?? getSavedResumeVolume()),
      0,
      100,
    )
    try {
      if (audio.paused) {
        const promise = audio.play()
        if (promise) await promise
      }
      setIsPlayingSync(true)
      await animateActiveTo(target, QUICK_SEC)
    } catch (error) {
      console.warn('[BGM Controller] Replay failed:', error)
    }
  }, [getActiveAudio, getSavedResumeVolume, setIsPlayingSync, animateActiveTo])

  const executeNext = useCallback(async () => {
    const list = tracksRef.current
    if (!list.length) return
    const baseIndex = currentIndexRef.current >= 0 ? currentIndexRef.current : Math.max(selectedIndexRef.current, 0)
    const nextIndex = baseIndex < list.length - 1 ? baseIndex + 1 : 0
    await executeCrossfadeToTrack(nextIndex)
  }, [executeCrossfadeToTrack])

  const executePrev = useCallback(async () => {
    const list = tracksRef.current
    if (!list.length) return
    const baseIndex = currentIndexRef.current >= 0 ? currentIndexRef.current : Math.max(selectedIndexRef.current, 0)
    const prevIndex = baseIndex > 0 ? baseIndex - 1 : list.length - 1
    await executeCrossfadeToTrack(prevIndex)
  }, [executeCrossfadeToTrack])

  const executeFadeOut = useCallback(async () => {
    if (currentIndexRef.current < 0) return
    const target = clamp(Number(settingsRef.current.fadeOutTarget), 0, 100)
    await animateActiveTo(target, settingsRef.current.fadeOutSec)
    trackLastVolumeRef.current = target
  }, [animateActiveTo])

  const executeFadeIn = useCallback(async () => {
    if (currentIndexRef.current < 0) {
      const index = selectedIndexRef.current >= 0 ? selectedIndexRef.current : (tracksRef.current.length ? 0 : -1)
      if (index >= 0) await executeCrossfadeToTrack(index, settingsRef.current.fadeInTarget)
      return
    }

    const audio = getActiveAudio()
    if (!audio) return
    try {
      if (audio.paused) {
        const promise = audio.play()
        if (promise) await promise
        setIsPlayingSync(true)
      }
      const target = clamp(Number(settingsRef.current.fadeInTarget), 0, 100)
      await animateActiveTo(target, settingsRef.current.fadeInSec)
      trackLastVolumeRef.current = target
    } catch (error) {
      console.warn('[BGM Controller] Fade In failed:', error)
    }
  }, [getActiveAudio, setIsPlayingSync, animateActiveTo, executeCrossfadeToTrack])

  const executeVolume = useCallback(async (target) => {
    const nextVolume = clamp(Number(target), 0, 100)
    if (currentIndexRef.current < 0) {
      setLiveVolumeState(nextVolume)
      return
    }
    await animateActiveTo(nextVolume, QUICK_SEC)
    trackLastVolumeRef.current = nextVolume
  }, [animateActiveTo])

  const executeTrack = useCallback(async (index) => {
    await executeCrossfadeToTrack(index)
  }, [executeCrossfadeToTrack])

  commandExecutorsRef.current = {
    play: executePlay,
    pause: executePause,
    stop: executeStop,
    prev: executePrev,
    next: executeNext,
    replay: executeReplay,
    fadeOut: executeFadeOut,
    fadeIn: executeFadeIn,
    volume: executeVolume,
    track: executeTrack,
  }

  const runCommand = useCallback(async (command) => {
    commandBusyRef.current = true
    setCommandStatus({ busy: true, current: command.label, queued: queuedCommandRef.current?.label || '' })

    try {
      const executor = commandExecutorsRef.current[command.type]
      if (executor) await executor(command.payload)
    } catch (error) {
      console.warn(`[BGM Controller] Command failed: ${command.label}`, error)
    }

    const next = queuedCommandRef.current
    queuedCommandRef.current = null

    if (next) {
      // Keep busy=true and immediately process only the one remembered command.
      setCommandStatus({ busy: true, current: next.label, queued: '' })
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await executeCommandRef.current(next)
      return
    }

    commandBusyRef.current = false
    setCommandStatus({ busy: false, current: '', queued: '' })
  }, [])

  executeCommandRef.current = runCommand

  const submitCommand = useCallback((type, payload = null, label = type) => {
    const command = { type, payload, label }

    if (commandBusyRef.current) {
      if (!queuedCommandRef.current) {
        queuedCommandRef.current = command
        setCommandStatus((prev) => ({ ...prev, queued: label }))
      }
      // If one next command is already queued, ignore additional inputs.
      return
    }

    executeCommandRef.current(command)
  }, [])

  // Public/UI command wrappers. Every transition enters the same single-slot queue.
  const playCurrent = useCallback(() => submitCommand('play', null, '재생'), [submitCommand])
  const pauseWithFade = useCallback(() => submitCommand('pause', null, '일시정지'), [submitCommand])
  const stopWithFade = useCallback(() => submitCommand('stop', null, '정지'), [submitCommand])
  const replay = useCallback(() => submitCommand('replay', null, '다시 재생'), [submitCommand])
  const nextTrack = useCallback(() => submitCommand('next', null, '다음곡'), [submitCommand])
  const prevTrack = useCallback(() => submitCommand('prev', null, '이전곡'), [submitCommand])
  const fadeOut = useCallback(() => submitCommand('fadeOut', null, `Fade Out ${settingsRef.current.fadeOutTarget}%`), [submitCommand])
  const fadeIn = useCallback(() => submitCommand('fadeIn', null, `Fade In ${settingsRef.current.fadeInTarget}%`), [submitCommand])
  const crossfadeToTrack = useCallback((index) => submitCommand('track', index, `${String(index + 1).padStart(2, '0')}번 트랙`), [submitCommand])

  const playAll = useCallback(() => {
    if (!tracksRef.current.length) return
    setPlaybackMode('all')
    setSelectedIndexSync(0)
    submitCommand('track', 0, '전체 재생 시작')
  }, [setPlaybackMode, setSelectedIndexSync, submitCommand])

  const handleEnded = useCallback((deckName) => {
    if (activeDeckRef.current !== deckName || switchingRef.current) return

    setIsPlayingSync(false)
    setCurrentTime(0)

    const mode = settingsRef.current.playbackMode
    const index = currentIndexRef.current
    const count = tracksRef.current.length

    if (mode === 'repeat' && index >= 0) {
      submitCommand('track', index, '반복 재생')
      return
    }

    if (mode === 'all' && index >= 0 && index < count - 1) {
      submitCommand('track', index + 1, '전체 순차 다음곡')
    }
  }, [setIsPlayingSync, submitCommand])

  const moveTrack = useCallback((from, to) => {
    const list = tracksRef.current
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return
    setTracks((prev) => {
      const currentId = currentIndexRef.current >= 0 ? prev[currentIndexRef.current]?.id : null
      const selectedId = selectedIndexRef.current >= 0 ? prev[selectedIndexRef.current]?.id : null
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      tracksRef.current = next
      setCurrentIndexSync(currentId ? next.findIndex((track) => track.id === currentId) : -1)
      setSelectedIndexSync(selectedId ? next.findIndex((track) => track.id === selectedId) : -1)
      return next
    })
  }, [setCurrentIndexSync, setSelectedIndexSync])

  const deleteTrack = useCallback((index) => {
    if (index === currentIndexRef.current && isPlayingRef.current) return
    const target = tracksRef.current[index]
    if (!target) return
    URL.revokeObjectURL(target.url)

    setTracks((prev) => {
      const currentId = currentIndexRef.current >= 0 ? prev[currentIndexRef.current]?.id : null
      const selectedId = selectedIndexRef.current >= 0 ? prev[selectedIndexRef.current]?.id : null
      const next = prev.filter((_, i) => i !== index)
      tracksRef.current = next
      const nextCurrent = currentId && currentId !== target.id ? next.findIndex((track) => track.id === currentId) : -1
      let nextSelected = selectedId && selectedId !== target.id ? next.findIndex((track) => track.id === selectedId) : -1
      if (nextSelected < 0 && next.length) nextSelected = Math.min(index, next.length - 1)
      setCurrentIndexSync(nextCurrent)
      setSelectedIndexSync(nextSelected)
      return next
    })
  }, [setCurrentIndexSync, setSelectedIndexSync])

  const clearAll = useCallback(() => {
    queuedCommandRef.current = null
    commandBusyRef.current = false
    setCommandStatus({ busy: false, current: '', queued: '' })
    abortTransition()

    const a = deckARef.current
    const b = deckBRef.current
    ;[a, b].forEach((audio) => {
      if (!audio) return
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      audio.volume = 0
    })

    tracksRef.current.forEach((track) => URL.revokeObjectURL(track.url))
    tracksRef.current = []
    activeDeckRef.current = 'A'
    switchingRef.current = false
    setTracks([])
    setCurrentIndexSync(-1)
    setSelectedIndexSync(-1)
    setIsPlayingSync(false)
    setCurrentTime(0)
    setDuration(0)
    const savedResume = getSavedResumeVolume()
    trackLastVolumeRef.current = savedResume
    setLiveVolumeState(savedResume)
  }, [abortTransition, getSavedResumeVolume, setCurrentIndexSync, setSelectedIndexSync, setIsPlayingSync])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (bindingAction) {
        event.preventDefault()
        setKeymap((prev) => ({ ...prev, [bindingAction]: event.code }))
        setBindingAction(null)
        return
      }

      const tag = document.activeElement?.tagName
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return

      const volumeMatch = event.code.match(/^(?:Digit|Numpad)([0-9])$/)
      if (volumeMatch) {
        event.preventDefault()
        const target = Number(volumeMatch[1]) * 10
        submitCommand('volume', target, `음량 ${target}%`)
        return
      }

      const action = Object.keys(keymap).find((name) => keymap[name] === event.code)
      if (action) {
        event.preventDefault()
        const label = ACTION_LABELS[action] || action
        submitCommand(action, null, label)
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [bindingAction, keymap, submitCommand])

  const updateSetting = (key, value) => {
    let nextValue = Number(value)
    if (!Number.isFinite(nextValue)) nextValue = 0
    if (['fadeOutTarget', 'fadeInTarget', 'resumeVolume'].includes(key)) nextValue = clamp(nextValue, 0, 100)
    if (['fadeOutSec', 'fadeInSec'].includes(key)) nextValue = Math.max(0.1, nextValue)
    if (key === 'autoFadeSec') nextValue = Math.max(0, nextValue)
    setSettingsSync((prev) => ({ ...prev, [key]: nextValue }))
  }

  const handleTimeUpdate = (deckName, event) => {
    if (activeDeckRef.current !== deckName) return
    setCurrentTime(event.currentTarget.currentTime)
  }

  const handleMetadata = (deckName, event) => {
    if (activeDeckRef.current !== deckName && !switchingRef.current) return
    setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)
  }

  const seek = (event) => {
    if (commandBusyRef.current) return
    const audio = getActiveAudio()
    if (!audio || !audio.duration) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1)
    audio.currentTime = ratio * audio.duration
    setCurrentTime(audio.currentTime)
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Event BGM Controller <span>v{VERSION}</span></h1>
          <p>Dual-deck Web Audio · Queued Control · Smooth Fade · Single / Repeat / Sequential Playlist</p>
        </div>
        <button className={dirty ? 'saveButton dirty' : 'saveButton saved'} disabled={!dirty} onClick={saveConfig}>
          {dirty ? '변경한 값 저장' : '저장됨'}
        </button>
      </header>

      <audio ref={deckARef} preload="metadata" onTimeUpdate={(e) => handleTimeUpdate('A', e)} onLoadedMetadata={(e) => handleMetadata('A', e)} onEnded={() => handleEnded('A')} />
      <audio ref={deckBRef} preload="metadata" onTimeUpdate={(e) => handleTimeUpdate('B', e)} onLoadedMetadata={(e) => handleMetadata('B', e)} onEnded={() => handleEnded('B')} />

      <main className="grid">
        <section className="panel playlistPanel">
          <div className="panelTitle"><strong>PLAYLIST</strong><button className="smallButton" onClick={clearAll}>Clear</button></div>
          <div className="panelBody playlistBody">
            <div className="dropZone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files) }}>
              MP3 파일을 여기에 드롭
              <button className="primaryButton" onClick={() => fileInputRef.current?.click()}>파일 선택</button>
              <input ref={fileInputRef} type="file" accept="audio/*,.mp3" multiple hidden onChange={(e) => addFiles(e.target.files)} />
            </div>

            <div className="playlist">
              {tracks.map((track, index) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={index}
                  count={tracks.length}
                  selected={index === selectedIndex}
                  playing={index === currentIndex && isPlaying}
                  dragOver={dragOverIndex === index}
                  onSelect={() => setSelectedIndex(index)}
                  onPlay={() => crossfadeToTrack(index)}
                  onMove={(to) => moveTrack(index, to)}
                  onDelete={() => deleteTrack(index)}
                  onDragStart={() => { draggedIndexRef.current = index }}
                  onDragOver={(e) => { e.preventDefault(); setDragOverIndex(index) }}
                  onDragLeave={() => setDragOverIndex(null)}
                  onDrop={(e) => { e.preventDefault(); const from = draggedIndexRef.current; setDragOverIndex(null); if (from !== null) moveTrack(from, index) }}
                />
              ))}
            </div>
          </div>
        </section>

        <section className="panel centerPanel">
          <div className="now">
            <div className="eyebrow">NOW PLAYING</div>
            <h2>{currentTrack?.file.name || '재생할 음원을 선택하세요'}</h2>

            <div className="progress" onClick={seek}><div style={{ width: `${duration ? (currentTime / duration) * 100 : 0}%` }} /></div>
            <div className="times"><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div>

            <div className="playbackModeCard">
              <div className="modeHeader">
                <div>
                  <div className="eyebrow">PLAYBACK MODE</div>
                  <p>기본값은 한 곡 재생입니다. 모드 변경 시 설정 저장 버튼이 활성화됩니다.</p>
                </div>
                <button className="playAllButton" disabled={!tracks.length} onClick={playAll}>▶ 전체 재생</button>
              </div>
              <div className="modeButtons">
                {[
                  ['single', '한 곡 재생'],
                  ['repeat', '반복 재생'],
                  ['all', '전체 순차 재생'],
                ].map(([mode, label]) => (
                  <button
                    key={mode}
                    className={playbackMode === mode ? 'modeButton active' : 'modeButton'}
                    onClick={() => setPlaybackMode(mode)}
                  >
                    <span>{label}</span>
                    <strong>{playbackMode === mode ? 'ON' : 'OFF'}</strong>
                  </button>
                ))}
              </div>
            </div>

            <div className="transport">
              <button onClick={prevTrack}>⏮ 이전</button>
              <button className="primaryButton" onClick={playCurrent}>▶ 재생</button>
              <button onClick={pauseWithFade}>⏸ 일시정지</button>
              <button className="dangerButton" onClick={stopWithFade}>■ 정지</button>
              <button onClick={nextTrack}>다음 ⏭</button>
            </div>

            <div className={commandStatus.busy ? 'commandStatus busy' : 'commandStatus'}>
              <span>{commandStatus.busy ? `처리 중 · ${commandStatus.current}` : '조작 대기'}</span>
              <strong>{commandStatus.queued ? `다음 · ${commandStatus.queued}` : commandStatus.busy ? '추가 입력 1개만 예약 가능' : 'READY'}</strong>
            </div>

            <div className="volumeCard">
              <div className="volumeHeader">
                <div><div className="eyebrow">CURRENT VOLUME</div><p>기본 재생 10% · 숫자키 0~9는 1.5초 Smooth · 전환 중 첫 입력 1개만 다음 명령으로 예약</p></div>
                <div className="volumeValue">{Math.round(liveVolume)}<span>%</span></div>
              </div>

              <div className="volumeGauge" aria-label={`현재 음량 ${Math.round(liveVolume)}%`}>
                <div className="volumeGaugeFill" style={{ width: `${clamp(liveVolume, 0, 100)}%` }} />
              </div>

              <input
                type="range"
                min="0"
                max="100"
                value={Math.round(liveVolume)}
                disabled={commandStatus.busy}
                onChange={(e) => setLiveVolume(e.target.value)}
              />
              <div className="volumeKeys">{Array.from({ length: 10 }, (_, i) => <div key={i}><strong>{i}</strong><span>{i * 10}%</span></div>)}</div>
            </div>
          </div>
        </section>

        <section className="panel controlPanel">
          <div className="panelTitle"><strong>CONTROL</strong></div>
          <div className="panelBody controls">
            <ControlBox title="Fade Control">
              <div className="formGrid">
                <NumberField label="Fade Out 시간(초)" value={settings.fadeOutSec} min="0.1" step="0.1" onChange={(v) => updateSetting('fadeOutSec', v)} />
                <NumberField label="Fade Out 목표(%)" value={settings.fadeOutTarget} min="0" max="100" onChange={(v) => updateSetting('fadeOutTarget', v)} />
                <NumberField label="Fade In 시간(초)" value={settings.fadeInSec} min="0.1" step="0.1" onChange={(v) => updateSetting('fadeInSec', v)} />
                <NumberField label="Fade In 목표(%)" value={settings.fadeInTarget} min="0" max="100" onChange={(v) => updateSetting('fadeInTarget', v)} />
              </div>
              <div className="fadeButtons"><button className="dangerButton" onClick={fadeOut}>Fade Out [</button><button className="primaryButton" onClick={fadeIn}>Fade In ]</button></div>
            </ControlBox>

            <ControlBox title="Stop / Pause 자동 Fade & 재생 복원">
              <div className="formGrid">
                <NumberField label="자동 Fade 시간(초)" value={settings.autoFadeSec} min="0" step="0.1" onChange={(v) => updateSetting('autoFadeSec', v)} />
                <NumberField label="재생 시작/복원 볼륨(%)" value={settings.resumeVolume} min="0" max="100" onChange={(v) => updateSetting('resumeVolume', v)} />
              </div>
              <p className="hint"><strong>기본 10%.</strong> 변경 후 상단 ‘변경한 값 저장’을 눌러야 재생 버튼에 적용됩니다. Pause/Stop은 0%까지 내려가지만 이 저장값을 덮어쓰지 않습니다.</p>
            </ControlBox>

            <ControlBox title="Keyboard Shortcuts">
              <div className="shortcutList">
                {Object.entries(ACTION_LABELS).map(([action, label]) => (
                  <div className="shortcut" key={action}><span>{label}</span><button className={bindingAction === action ? 'keyButton recording' : 'keyButton'} onClick={() => setBindingAction(action)}>{bindingAction === action ? '키 입력...' : prettyKey(keymap[action])}</button></div>
                ))}
              </div>
              <p className="hint">기본: = 재생 / - 일시정지 / \\ 정지 / , 이전 / . 다음 / / Replay / [ Fade Out / ] Fade In</p>
            </ControlBox>
          </div>
        </section>
      </main>

      <footer><span><strong>Event BGM Controller {VERSION}</strong> · Web Event Audio Utility</span><span>Created by <strong>Eunsu Kim</strong></span></footer>
      <div className="warning"><strong>PowerPoint 안내:</strong> 웹 버전은 브라우저가 활성화되어 있을 때만 단축키를 받습니다.</div>
    </div>
  )
}

function ControlBox({ title, children }) {
  return <div className="controlBox"><h3>{title}</h3>{children}</div>
}

function NumberField({ label, value, onChange, ...props }) {
  return <label className="numberField"><span>{label}</span><input type="number" value={value} onChange={(e) => onChange(e.target.value)} {...props} /></label>
}

function TrackRow({ track, index, count, selected, playing, dragOver, onSelect, onPlay, onMove, onDelete, onDragStart, onDragOver, onDragLeave, onDrop }) {
  const wrapRef = useRef(null)
  const textRef = useRef(null)
  const [marquee, setMarquee] = useState(null)

  const startMarquee = () => {
    const wrap = wrapRef.current
    const text = textRef.current
    if (!wrap || !text) return
    const overflow = text.scrollWidth - wrap.clientWidth
    if (overflow > 8) setMarquee({ distance: -(overflow + 12), duration: Math.max(3.5, overflow / 45) })
  }

  return (
    <div className={`track ${selected ? 'selected' : ''} ${playing ? 'playing' : ''} ${dragOver ? 'dragOver' : ''}`} draggable onClick={onSelect} onDragStart={onDragStart} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <div className="trackMain">
        <span className="trackNum">{String(index + 1).padStart(2, '0')}</span>
        <div ref={wrapRef} className="trackNameWrap" onMouseEnter={startMarquee} onMouseLeave={() => setMarquee(null)}>
          <span ref={textRef} className={marquee ? 'trackName marquee' : 'trackName'} style={marquee ? { '--marquee-distance': `${marquee.distance}px`, '--marquee-duration': `${marquee.duration}s` } : undefined}>{track.file.name}</span>
        </div>
        <div className="trackHint">{playing ? '현재 재생 중' : selected ? '선택됨 · 재생 가능 버튼으로 전환' : '클릭하여 선택 · Drag로 순서 변경'}</div>
      </div>

      <div className="trackActions" onClick={(e) => e.stopPropagation()}>
        <button disabled={index === 0} onClick={() => onMove(index - 1)}>↑</button>
        <button disabled={index === count - 1} onClick={() => onMove(index + 1)}>↓</button>
        <button className="delete" disabled={playing} onClick={onDelete}>×</button>
      </div>

      <div className="trackState" onClick={(e) => e.stopPropagation()}>
        {playing ? <div className="playingBadge">재생 중</div> : <button className="trackPlayButton" onClick={onPlay}>재생 가능</button>}
      </div>
    </div>
  )
}
