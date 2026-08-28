import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const VERSION = '1.7'
const SETTINGS_KEY = 'eventBgmSettings17'
const KEYMAP_KEY = 'eventBgmKeymap17'
const QUICK_SEC = 1.5

const DEFAULT_SETTINGS = {
  fadeOutSec: 3,
  fadeOutTarget: 10,
  fadeInSec: 3,
  fadeInTarget: 60,
  autoFadeSec: 1.5,
  resumeVolume: 50,
  currentVolume: 50,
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
  const fileInputRef = useRef(null)
  const draggedIndexRef = useRef(null)
  const switchingRef = useRef(false)

  const loadedSettings = useMemo(() => loadLocal(SETTINGS_KEY, DEFAULT_SETTINGS), [])
  const loadedKeymap = useMemo(() => loadLocal(KEYMAP_KEY, DEFAULT_KEYMAP), [])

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
  const [liveVolume, setLiveVolumeState] = useState(clamp(loadedSettings.currentVolume, 0, 100))
  const [dragOverIndex, setDragOverIndex] = useState(null)

  const currentTrack = currentIndex >= 0 ? tracks[currentIndex] : null
  const dirty = useMemo(
    () => !sameObject(settings, savedSettings) || !sameObject(keymap, savedKeymap),
    [settings, savedSettings, keymap, savedKeymap],
  )

  const playbackMode = ['single', 'repeat', 'all'].includes(settings.playbackMode)
    ? settings.playbackMode
    : 'single'

  const setPlaybackMode = useCallback((mode) => {
    if (!['single', 'repeat', 'all'].includes(mode)) return
    setSettings((prev) => ({ ...prev, playbackMode: mode }))
  }, [])

  const getDeck = useCallback((name) => (name === 'A' ? deckARef.current : deckBRef.current), [])
  const getActiveAudio = useCallback(() => getDeck(activeDeckRef.current), [getDeck])
  const getStandbyAudio = useCallback(() => getDeck(activeDeckRef.current === 'A' ? 'B' : 'A'), [getDeck])

  useEffect(() => {
    const a = deckARef.current
    const b = deckBRef.current
    const initialPercent = clamp(loadedSettings.currentVolume, 0, 100)
    const volume = initialPercent / 100
    if (a) a.volume = volume
    if (b) b.volume = 0
    setLiveVolumeState(initialPercent)
  }, [loadedSettings.currentVolume])

  useEffect(() => () => {
    if (fadeFrameRef.current) cancelAnimationFrame(fadeFrameRef.current)
  }, [])

  const saveConfig = useCallback(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
      localStorage.setItem(KEYMAP_KEY, JSON.stringify(keymap))
      setSavedSettings(clone(settings))
      setSavedKeymap(clone(keymap))
    } catch (error) {
      console.warn('[BGM Controller] Save failed:', error)
    }
  }, [settings, keymap])

  const cancelFade = useCallback(() => {
    if (fadeFrameRef.current) {
      cancelAnimationFrame(fadeFrameRef.current)
      fadeFrameRef.current = null
    }
  }, [])

  const setLiveVolume = useCallback((percent, updateSetting = true) => {
    const audio = getActiveAudio()
    if (!audio) return
    const value = clamp(Number(percent) || 0, 0, 100)
    audio.volume = value / 100
    setLiveVolumeState(value)
    if (updateSetting) setSettings((prev) => ({ ...prev, currentVolume: Math.round(value) }))
  }, [getActiveAudio])

  const fadeAudio = useCallback((audio, targetPercent, seconds, callback, onFrame) => {
    if (!audio) return
    cancelFade()

    const target = clamp(Number(targetPercent) || 0, 0, 100) / 100
    const start = audio.volume
    const sec = Math.max(0, Number(seconds) || 0)

    if (sec === 0 || Math.abs(target - start) < 0.0001) {
      audio.volume = target
      onFrame?.(target * 100)
      callback?.()
      return
    }

    const started = performance.now()
    const total = sec * 1000

    const tick = (now) => {
      const t = Math.min(1, (now - started) / total)
      const eased = t * t * (3 - 2 * t)
      audio.volume = clamp(start + (target - start) * eased, 0, 1)
      onFrame?.(audio.volume * 100)

      if (t < 1) {
        fadeFrameRef.current = requestAnimationFrame(tick)
      } else {
        fadeFrameRef.current = null
        audio.volume = target
        onFrame?.(target * 100)
        callback?.()
      }
    }

    fadeFrameRef.current = requestAnimationFrame(tick)
  }, [cancelFade])

  const fadeActiveTo = useCallback((targetPercent, seconds, callback, updateSetting = true) => {
    const audio = getActiveAudio()
    if (!audio) return
    fadeAudio(audio, targetPercent, seconds, () => {
      const finalValue = Math.round(clamp(Number(targetPercent) || 0, 0, 100))
      setLiveVolumeState(finalValue)
      if (updateSetting) setSettings((prev) => ({ ...prev, currentVolume: finalValue }))
      callback?.()
    }, (percent) => {
      setLiveVolumeState(clamp(percent, 0, 100))
    })
  }, [getActiveAudio, fadeAudio])

  const crossfadeToTrack = useCallback(async (index) => {
    if (switchingRef.current || !tracks[index]) return

    const oldAudio = getActiveAudio()
    const newAudio = getStandbyAudio()
    if (!oldAudio || !newAudio) return

    setSelectedIndex(index)
    if (index === currentIndex && isPlaying && !oldAudio.paused) return

    switchingRef.current = true
    cancelFade()

    const oldVolumePercent = Math.round(oldAudio.volume * 100)
    setLiveVolumeState(oldVolumePercent)
    const targetPercent = oldVolumePercent > 0
      ? oldVolumePercent
      : clamp(settings.resumeVolume || settings.fadeInTarget || 50, 0, 100)

    newAudio.pause()
    newAudio.src = tracks[index].url
    newAudio.currentTime = 0
    newAudio.volume = 0
    newAudio.load()

    try {
      // IMPORTANT: play() is called immediately inside the user's click/keyboard action.
      // This preserves browser user-activation permission; waiting for the old fade first can be blocked.
      const playPromise = newAudio.play()
      if (playPromise) await playPromise
    } catch (error) {
      switchingRef.current = false
      console.warn('[BGM Controller] New track play() failed:', error)
      return
    }

    const oldStart = oldAudio.paused ? 0 : oldAudio.volume
    const newTarget = targetPercent / 100
    const started = performance.now()
    const total = QUICK_SEC * 1000

    const finish = () => {
      oldAudio.pause()
      oldAudio.volume = 0
      activeDeckRef.current = activeDeckRef.current === 'A' ? 'B' : 'A'
      setCurrentIndex(index)
      setSelectedIndex(index)
      setIsPlaying(true)
      setCurrentTime(newAudio.currentTime || 0)
      setDuration(Number.isFinite(newAudio.duration) ? newAudio.duration : 0)
      setLiveVolumeState(targetPercent)
      setSettings((prev) => ({ ...prev, currentVolume: Math.round(targetPercent) }))
      switchingRef.current = false
    }

    const tick = (now) => {
      const t = Math.min(1, (now - started) / total)
      const eased = t * t * (3 - 2 * t)
      oldAudio.volume = clamp(oldStart * (1 - eased), 0, 1)
      newAudio.volume = clamp(newTarget * eased, 0, 1)

      // Visualize the crossfade in real time. The gauge follows the louder deck,
      // so users can see the handoff instead of a final-value jump.
      setLiveVolumeState(Math.max(oldAudio.volume, newAudio.volume) * 100)

      if (t < 1) {
        fadeFrameRef.current = requestAnimationFrame(tick)
      } else {
        fadeFrameRef.current = null
        newAudio.volume = newTarget
        finish()
      }
    }

    // Show the new row as playing as soon as it has actually started.
    setCurrentIndex(index)
    setIsPlaying(true)
    fadeFrameRef.current = requestAnimationFrame(tick)
  }, [tracks, currentIndex, isPlaying, settings.resumeVolume, settings.fadeInTarget, getActiveAudio, getStandbyAudio, cancelFade])

  const addFiles = useCallback((files) => {
    const incoming = [...files]
      .filter((file) => file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko-KR', { numeric: true, sensitivity: 'base' }))
      .map((file) => ({ id: makeId(), file, url: URL.createObjectURL(file) }))

    if (!incoming.length) return
    setTracks((prev) => {
      if (!prev.length) setSelectedIndex(0)
      return [...prev, ...incoming]
    })
  }, [])

  const playCurrent = useCallback(async () => {
    if (currentIndex < 0) {
      if (selectedIndex >= 0) await crossfadeToTrack(selectedIndex)
      return
    }

    const audio = getActiveAudio()
    if (!audio) return
    cancelFade()

    const target = clamp(settings.resumeVolume || settings.fadeInTarget || 50, 0, 100)
    if (audio.volume === 0) audio.volume = 0

    try {
      const promise = audio.play()
      if (promise) await promise
      setIsPlaying(true)
      if (audio.volume === 0) fadeActiveTo(target, QUICK_SEC)
    } catch (error) {
      console.warn('[BGM Controller] Play failed:', error)
    }
  }, [currentIndex, selectedIndex, crossfadeToTrack, getActiveAudio, cancelFade, settings.resumeVolume, settings.fadeInTarget, fadeActiveTo])

  const pauseWithFade = useCallback(() => {
    const audio = getActiveAudio()
    if (!audio || audio.paused) return
    const restore = Math.max(1, Math.round(audio.volume * 100))
    fadeActiveTo(0, settings.autoFadeSec, () => {
      audio.pause()
      setIsPlaying(false)
      setSettings((prev) => ({ ...prev, resumeVolume: restore, currentVolume: 0 }))
    }, false)
  }, [getActiveAudio, fadeActiveTo, settings.autoFadeSec])

  const stopWithFade = useCallback(() => {
    const audio = getActiveAudio()
    if (!audio || currentIndex < 0) return
    const restore = Math.max(1, Math.round(audio.volume * 100))
    fadeActiveTo(0, settings.autoFadeSec, () => {
      audio.pause()
      audio.currentTime = 0
      setCurrentTime(0)
      setIsPlaying(false)
      setSettings((prev) => ({ ...prev, resumeVolume: restore, currentVolume: 0 }))
    }, false)
  }, [getActiveAudio, currentIndex, fadeActiveTo, settings.autoFadeSec])

  const replay = useCallback(async () => {
    const audio = getActiveAudio()
    if (!audio || currentIndex < 0) return
    cancelFade()
    audio.currentTime = 0
    const target = clamp(settings.resumeVolume || settings.fadeInTarget || 50, 0, 100)
    if (audio.volume === 0) audio.volume = 0
    try {
      const promise = audio.play()
      if (promise) await promise
      setIsPlaying(true)
      if (audio.volume === 0) fadeActiveTo(target, QUICK_SEC)
    } catch (error) {
      console.warn('[BGM Controller] Replay failed:', error)
    }
  }, [getActiveAudio, currentIndex, cancelFade, settings.resumeVolume, settings.fadeInTarget, fadeActiveTo])

  const nextTrack = useCallback(() => {
    if (!tracks.length) return
    const base = currentIndex >= 0 ? currentIndex : Math.max(selectedIndex, 0)
    crossfadeToTrack(base < tracks.length - 1 ? base + 1 : 0)
  }, [tracks.length, currentIndex, selectedIndex, crossfadeToTrack])

  const prevTrack = useCallback(() => {
    if (!tracks.length) return
    const base = currentIndex >= 0 ? currentIndex : Math.max(selectedIndex, 0)
    crossfadeToTrack(base > 0 ? base - 1 : tracks.length - 1)
  }, [tracks.length, currentIndex, selectedIndex, crossfadeToTrack])

  const playAll = useCallback(() => {
    if (!tracks.length) return
    setPlaybackMode('all')
    setSelectedIndex(0)
    crossfadeToTrack(0)
  }, [tracks.length, setPlaybackMode, crossfadeToTrack])

  const handleEnded = useCallback((deckName) => {
    if (activeDeckRef.current !== deckName || switchingRef.current) return

    setIsPlaying(false)
    setCurrentTime(0)

    if (playbackMode === 'repeat' && currentIndex >= 0) {
      crossfadeToTrack(currentIndex)
      return
    }

    if (playbackMode === 'all' && currentIndex >= 0 && currentIndex < tracks.length - 1) {
      crossfadeToTrack(currentIndex + 1)
    }
  }, [playbackMode, currentIndex, tracks.length, crossfadeToTrack])

  const fadeOut = useCallback(() => {
    fadeActiveTo(settings.fadeOutTarget, settings.fadeOutSec)
  }, [fadeActiveTo, settings.fadeOutTarget, settings.fadeOutSec])

  const fadeIn = useCallback(async () => {
    if (currentIndex < 0) {
      if (selectedIndex >= 0) await crossfadeToTrack(selectedIndex)
      return
    }

    const audio = getActiveAudio()
    if (!audio) return
    try {
      if (audio.paused) {
        const promise = audio.play()
        if (promise) await promise
        setIsPlaying(true)
      }
      fadeActiveTo(settings.fadeInTarget, settings.fadeInSec)
    } catch (error) {
      console.warn('[BGM Controller] Fade In play failed:', error)
    }
  }, [currentIndex, selectedIndex, crossfadeToTrack, getActiveAudio, fadeActiveTo, settings.fadeInTarget, settings.fadeInSec])

  const moveTrack = useCallback((from, to) => {
    if (from === to || from < 0 || to < 0 || from >= tracks.length || to >= tracks.length) return
    setTracks((prev) => {
      const currentId = currentIndex >= 0 ? prev[currentIndex]?.id : null
      const selectedId = selectedIndex >= 0 ? prev[selectedIndex]?.id : null
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      setCurrentIndex(currentId ? next.findIndex((track) => track.id === currentId) : -1)
      setSelectedIndex(selectedId ? next.findIndex((track) => track.id === selectedId) : -1)
      return next
    })
  }, [tracks.length, currentIndex, selectedIndex])

  const deleteTrack = useCallback((index) => {
    if (index === currentIndex && isPlaying) return
    const target = tracks[index]
    if (!target) return
    URL.revokeObjectURL(target.url)

    setTracks((prev) => {
      const currentId = currentIndex >= 0 ? prev[currentIndex]?.id : null
      const selectedId = selectedIndex >= 0 ? prev[selectedIndex]?.id : null
      const next = prev.filter((_, i) => i !== index)
      const nextCurrent = currentId && currentId !== target.id ? next.findIndex((track) => track.id === currentId) : -1
      let nextSelected = selectedId && selectedId !== target.id ? next.findIndex((track) => track.id === selectedId) : -1
      if (nextSelected < 0 && next.length) nextSelected = Math.min(index, next.length - 1)
      setCurrentIndex(nextCurrent)
      setSelectedIndex(nextSelected)
      return next
    })
  }, [tracks, currentIndex, selectedIndex, isPlaying])

  const clearAll = useCallback(() => {
    cancelFade()
    const a = deckARef.current
    const b = deckBRef.current
    ;[a, b].forEach((audio) => {
      if (!audio) return
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      audio.volume = 0
    })
    tracks.forEach((track) => URL.revokeObjectURL(track.url))
    activeDeckRef.current = 'A'
    switchingRef.current = false
    setTracks([])
    setCurrentIndex(-1)
    setSelectedIndex(-1)
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setLiveVolumeState(0)
  }, [tracks, cancelFade])

  const actions = useMemo(() => ({
    play: playCurrent,
    pause: pauseWithFade,
    stop: stopWithFade,
    prev: prevTrack,
    next: nextTrack,
    replay,
    fadeOut,
    fadeIn,
  }), [playCurrent, pauseWithFade, stopWithFade, prevTrack, nextTrack, replay, fadeOut, fadeIn])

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
        fadeActiveTo(Number(volumeMatch[1]) * 10, QUICK_SEC)
        return
      }

      const action = Object.keys(keymap).find((name) => keymap[name] === event.code)
      if (action && actions[action]) {
        event.preventDefault()
        actions[action]()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [bindingAction, keymap, actions, fadeActiveTo])

  const updateSetting = (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: Number(value) }))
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
          <p>Dual-deck Web Audio · Smooth Fade · Single / Repeat / Sequential Playlist</p>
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

            <div className="volumeCard">
              <div className="volumeHeader">
                <div><div className="eyebrow">CURRENT VOLUME</div><p>숫자키 0~9 → 0~90% / 1.5초 Smooth</p></div>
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
                onChange={(e) => { cancelFade(); setLiveVolume(e.target.value) }}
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

            <ControlBox title="Stop / Pause 자동 Fade">
              <div className="formGrid">
                <NumberField label="자동 Fade 시간(초)" value={settings.autoFadeSec} min="0" step="0.1" onChange={(v) => updateSetting('autoFadeSec', v)} />
                <NumberField label="재생 복원 볼륨(%)" value={settings.resumeVolume} min="0" max="100" onChange={(v) => updateSetting('resumeVolume', v)} />
              </div>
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
