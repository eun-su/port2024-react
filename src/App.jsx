import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const VERSION = '1.4'
const SETTINGS_KEY = 'eventBgmSettings14'
const KEYMAP_KEY = 'eventBgmKeymap14'

const DEFAULT_SETTINGS = {
  fadeOutSec: 3,
  fadeOutTarget: 20,
  fadeInSec: 3,
  fadeInTarget: 80,
  autoFadeSec: 2,
  resumeVolume: 50,
  currentVolume: 50,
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

const safeLoad = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback
  } catch {
    return fallback
  }
}

const prettyKey = (code) => {
  const map = {
    BracketLeft: '[',
    BracketRight: ']',
    Equal: '=',
    Minus: '-',
    Backslash: '\\',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Space: 'Space',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    Escape: 'Esc',
    Enter: 'Enter',
  }
  if (map[code]) return map[code]
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`
  return code
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

const formatTime = (sec) => {
  if (!Number.isFinite(sec)) return '00:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export default function App() {
  const audioRef = useRef(null)
  const fileInputRef = useRef(null)
  const fadeFrameRef = useRef(null)
  const draggedIndexRef = useRef(null)

  const [tracks, setTracks] = useState([])
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [settings, setSettings] = useState(() => safeLoad(SETTINGS_KEY, DEFAULT_SETTINGS))
  const [keymap, setKeymap] = useState(() => safeLoad(KEYMAP_KEY, DEFAULT_KEYMAP))
  const [bindingAction, setBindingAction] = useState(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [dragOverIndex, setDragOverIndex] = useState(null)

  const currentTrack = currentIndex >= 0 ? tracks[currentIndex] : null

  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch {}
  }, [settings])

  useEffect(() => {
    try { localStorage.setItem(KEYMAP_KEY, JSON.stringify(keymap)) } catch {}
  }, [keymap])

  useEffect(() => () => {
    tracks.forEach((track) => URL.revokeObjectURL(track.url))
    if (fadeFrameRef.current) cancelAnimationFrame(fadeFrameRef.current)
  }, [tracks])

  const cancelFade = useCallback(() => {
    if (fadeFrameRef.current) {
      cancelAnimationFrame(fadeFrameRef.current)
      fadeFrameRef.current = null
    }
  }, [])

  const setVolume = useCallback((percent, persist = true) => {
    const audio = audioRef.current
    if (!audio) return
    const next = clamp(Number(percent) || 0, 0, 100)
    audio.volume = next / 100
    if (persist) {
      setSettings((prev) => ({ ...prev, currentVolume: Math.round(next) }))
    }
  }, [])

  const fadeTo = useCallback((targetPercent, seconds, callback) => {
    const audio = audioRef.current
    if (!audio) return

    cancelFade()
    const target = clamp(Number(targetPercent) || 0, 0, 100)
    const sec = Math.max(0, Number(seconds) || 0)
    const start = audio.volume * 100

    if (sec === 0 || Math.abs(target - start) < 0.01) {
      audio.volume = target / 100
      setSettings((prev) => ({ ...prev, currentVolume: Math.round(target) }))
      callback?.()
      return
    }

    const started = performance.now()
    const total = sec * 1000

    const tick = (now) => {
      const t = Math.min(1, (now - started) / total)
      const eased = t * t * (3 - 2 * t)
      const value = start + (target - start) * eased
      audio.volume = clamp(value, 0, 100) / 100

      if (t < 1) {
        fadeFrameRef.current = requestAnimationFrame(tick)
      } else {
        fadeFrameRef.current = null
        audio.volume = target / 100
        setSettings((prev) => ({ ...prev, currentVolume: Math.round(target) }))
        callback?.()
      }
    }

    fadeFrameRef.current = requestAnimationFrame(tick)
  }, [cancelFade])

  const selectTrack = useCallback((index, autoplay = false) => {
    const audio = audioRef.current
    const track = tracks[index]
    if (!audio || !track) return

    cancelFade()
    setCurrentIndex(index)
    audio.src = track.url
    audio.load()
    setCurrentTime(0)
    setDuration(0)

    if (autoplay) {
      requestAnimationFrame(async () => {
        if (audio.volume === 0) {
          audio.volume = clamp(settings.resumeVolume, 0, 100) / 100
        }
        try { await audio.play() } catch {}
      })
    }
  }, [tracks, settings.resumeVolume, cancelFade])

  const addFiles = useCallback((fileList) => {
    const incoming = [...fileList]
      .filter((file) => file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name))
      .map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))

    if (!incoming.length) return

    setTracks((prev) => {
      const next = [...prev, ...incoming]
      if (prev.length === 0) {
        requestAnimationFrame(() => {
          const audio = audioRef.current
          if (!audio) return
          audio.src = next[0].url
          audio.load()
          setCurrentIndex(0)
        })
      }
      return next
    })
  }, [])

  const moveTrack = useCallback((from, to) => {
    if (from === to || from < 0 || to < 0 || from >= tracks.length || to >= tracks.length) return

    setTracks((prev) => {
      const currentId = currentIndex >= 0 ? prev[currentIndex]?.id : null
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)

      if (currentId) {
        const nextIndex = next.findIndex((track) => track.id === currentId)
        setCurrentIndex(nextIndex)
      }
      return next
    })
  }, [tracks.length, currentIndex])

  const deleteTrack = useCallback((index) => {
    const audio = audioRef.current
    const deleting = tracks[index]
    if (!deleting) return

    const deletingCurrent = index === currentIndex
    if (deletingCurrent && audio) {
      cancelFade()
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }

    URL.revokeObjectURL(deleting.url)

    setTracks((prev) => {
      const next = prev.filter((_, i) => i !== index)

      if (!next.length) {
        setCurrentIndex(-1)
        setCurrentTime(0)
        setDuration(0)
      } else if (deletingCurrent) {
        const nextIndex = Math.min(index, next.length - 1)
        setCurrentIndex(nextIndex)
        requestAnimationFrame(() => {
          if (!audioRef.current) return
          audioRef.current.src = next[nextIndex].url
          audioRef.current.load()
        })
      } else if (index < currentIndex) {
        setCurrentIndex((prevIndex) => prevIndex - 1)
      }

      return next
    })
  }, [tracks, currentIndex, cancelFade])

  const playCurrent = useCallback(async () => {
    const audio = audioRef.current
    if (!audio || currentIndex < 0) return
    cancelFade()

    if (audio.volume === 0) {
      const restore = clamp(settings.resumeVolume, 0, 100)
      audio.volume = restore / 100
      setSettings((prev) => ({ ...prev, currentVolume: restore }))
    }

    try { await audio.play() } catch {}
  }, [currentIndex, settings.resumeVolume, cancelFade])

  const pauseWithFade = useCallback(() => {
    const audio = audioRef.current
    if (!audio || audio.paused) return
    const restore = Math.round(audio.volume * 100)
    setSettings((prev) => ({ ...prev, resumeVolume: restore }))
    fadeTo(0, settings.autoFadeSec, () => audio.pause())
  }, [fadeTo, settings.autoFadeSec])

  const stopWithFade = useCallback(() => {
    const audio = audioRef.current
    if (!audio || currentIndex < 0) return
    const restore = Math.round(audio.volume * 100)
    setSettings((prev) => ({ ...prev, resumeVolume: restore }))
    fadeTo(0, settings.autoFadeSec, () => {
      audio.pause()
      audio.currentTime = 0
    })
  }, [currentIndex, fadeTo, settings.autoFadeSec])

  const replay = useCallback(async () => {
    const audio = audioRef.current
    if (!audio || currentIndex < 0) return
    cancelFade()
    audio.currentTime = 0
    if (audio.volume === 0) {
      audio.volume = clamp(settings.resumeVolume, 0, 100) / 100
    }
    try { await audio.play() } catch {}
  }, [currentIndex, settings.resumeVolume, cancelFade])

  const nextTrack = useCallback(() => {
    if (!tracks.length) return
    selectTrack(currentIndex < tracks.length - 1 ? currentIndex + 1 : 0, true)
  }, [tracks.length, currentIndex, selectTrack])

  const prevTrack = useCallback(() => {
    if (!tracks.length) return
    selectTrack(currentIndex > 0 ? currentIndex - 1 : tracks.length - 1, true)
  }, [tracks.length, currentIndex, selectTrack])

  const fadeOut = useCallback(
    () => fadeTo(settings.fadeOutTarget, settings.fadeOutSec),
    [fadeTo, settings.fadeOutTarget, settings.fadeOutSec],
  )

  const fadeIn = useCallback(async () => {
    const audio = audioRef.current
    if (!audio || currentIndex < 0) return
    if (audio.paused) {
      try { await audio.play() } catch {}
    }
    fadeTo(settings.fadeInTarget, settings.fadeInSec)
  }, [currentIndex, fadeTo, settings.fadeInTarget, settings.fadeInSec])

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
        cancelFade()
        setVolume(Number(volumeMatch[1]) * 10)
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
  }, [bindingAction, keymap, actions, cancelFade, setVolume])

  const clearAll = () => {
    const audio = audioRef.current
    cancelFade()
    audio?.pause()
    tracks.forEach((track) => URL.revokeObjectURL(track.url))
    setTracks([])
    setCurrentIndex(-1)
    setCurrentTime(0)
    setDuration(0)
    if (audio) {
      audio.removeAttribute('src')
      audio.load()
    }
  }

  const updateSetting = (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: Number(value) }))
  }

  return (
    <div className="app">
      <header>
        <div>
          <h1>Event BGM Controller <span>v{VERSION}</span></h1>
          <p>Local MP3 Player · Playlist · Fade · Custom Hotkeys · Event Operation</p>
        </div>
        <span className="badge">WEB APP</span>
      </header>

      <main className="grid">
        <section className="panel">
          <div className="panelTitle">
            <strong>PLAYLIST</strong>
            <button className="smallButton" onClick={clearAll}>Clear</button>
          </div>
          <div className="panelBody">
            <div
              className="dropZone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                addFiles(e.dataTransfer.files)
              }}
            >
              MP3 파일을 여기에 드롭
              <button className="primaryButton" onClick={() => fileInputRef.current?.click()}>파일 선택</button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,.mp3"
                hidden
                onChange={(e) => addFiles(e.target.files)}
              />
            </div>

            <div className="playlist">
              {tracks.map((track, index) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={index}
                  active={index === currentIndex}
                  dragOver={dragOverIndex === index}
                  onSelect={() => selectTrack(index, false)}
                  onPlay={() => selectTrack(index, true)}
                  onMove={(to) => moveTrack(index, to)}
                  onDelete={() => deleteTrack(index)}
                  onDragStart={() => { draggedIndexRef.current = index }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragOverIndex(index)
                  }}
                  onDragLeave={() => setDragOverIndex(null)}
                  onDrop={(e) => {
                    e.preventDefault()
                    const from = draggedIndexRef.current
                    setDragOverIndex(null)
                    if (from !== null) moveTrack(from, index)
                  }}
                  count={tracks.length}
                />
              ))}
            </div>
          </div>
        </section>

        <section className="panel centerPanel">
          <div className="now">
            <div className="eyebrow">NOW SELECTED</div>
            <h2>{currentTrack?.file.name || 'MP3 파일을 선택하세요'}</h2>

            <audio
              ref={audioRef}
              preload="metadata"
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              onEnded={() => setCurrentTime(0)}
            />

            <div
              className="progress"
              onClick={(e) => {
                const audio = audioRef.current
                if (!audio || !duration) return
                const rect = e.currentTarget.getBoundingClientRect()
                audio.currentTime = clamp((e.clientX - rect.left) / rect.width, 0, 1) * duration
              }}
            >
              <div style={{ width: `${duration ? (currentTime / duration) * 100 : 0}%` }} />
            </div>
            <div className="times">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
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
                <div>
                  <div className="eyebrow">CURRENT VOLUME</div>
                  <p>숫자키 0~9 = 0~90%</p>
                </div>
                <div className="volumeValue">{settings.currentVolume}<span>%</span></div>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={settings.currentVolume}
                onChange={(e) => {
                  cancelFade()
                  setVolume(e.target.value)
                }}
              />
              <div className="volumeKeys">
                {Array.from({ length: 10 }, (_, i) => (
                  <div key={i}><strong>{i}</strong><span>{i * 10}%</span></div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panelTitle"><strong>CONTROL</strong></div>
          <div className="panelBody controls">
            <ControlBox title="Fade Control">
              <div className="formGrid">
                <NumberField label="Fade Out 시간(초)" value={settings.fadeOutSec} min="0.1" step="0.1" onChange={(v) => updateSetting('fadeOutSec', v)} />
                <NumberField label="Fade Out 목표(%)" value={settings.fadeOutTarget} min="0" max="100" onChange={(v) => updateSetting('fadeOutTarget', v)} />
                <NumberField label="Fade In 시간(초)" value={settings.fadeInSec} min="0.1" step="0.1" onChange={(v) => updateSetting('fadeInSec', v)} />
                <NumberField label="Fade In 목표(%)" value={settings.fadeInTarget} min="0" max="100" onChange={(v) => updateSetting('fadeInTarget', v)} />
              </div>
              <div className="fadeButtons">
                <button className="dangerButton" onClick={fadeOut}>Fade Out [</button>
                <button className="primaryButton" onClick={fadeIn}>Fade In ]</button>
              </div>
            </ControlBox>

            <ControlBox title="Stop / Pause 자동 Fade">
              <div className="formGrid">
                <NumberField label="자동 Fade 시간(초)" value={settings.autoFadeSec} min="0" step="0.1" onChange={(v) => updateSetting('autoFadeSec', v)} />
                <NumberField label="재생 시 복원 볼륨(%)" value={settings.resumeVolume} min="0" max="100" onChange={(v) => updateSetting('resumeVolume', v)} />
              </div>
            </ControlBox>

            <ControlBox title="Keyboard Shortcuts">
              <div className="shortcutList">
                {Object.entries(ACTION_LABELS).map(([action, label]) => (
                  <div className="shortcut" key={action}>
                    <span>{label}</span>
                    <button
                      className={bindingAction === action ? 'keyButton recording' : 'keyButton'}
                      onClick={() => setBindingAction(action)}
                    >
                      {bindingAction === action ? '키 입력...' : prettyKey(keymap[action])}
                    </button>
                  </div>
                ))}
              </div>
              <p className="hint">
                기본: = 재생 / - 일시정지 / \\ 정지 / , 이전 / . 다음 / / Replay / [ Fade Out / ] Fade In
              </p>
            </ControlBox>
          </div>
        </section>
      </main>

      <footer>
        <span><strong>Event BGM Controller {VERSION}</strong> · Browser-based Event Audio Utility</span>
        <span>Created by <strong>Eunsu Kim</strong></span>
      </footer>

      <div className="warning">
        <strong>PowerPoint 안내:</strong> 브라우저 기반 1.x 버전은 PowerPoint가 활성 창일 때 전역 단축키를 받을 수 없습니다.
        PPT가 활성화된 상태에서도 BGM 단축키 제어가 필요하면 데스크톱 앱 버전이 필요합니다.
      </div>
    </div>
  )
}

function ControlBox({ title, children }) {
  return (
    <div className="controlBox">
      <h3>{title}</h3>
      {children}
    </div>
  )
}

function NumberField({ label, value, onChange, ...props }) {
  return (
    <label className="numberField">
      <span>{label}</span>
      <input type="number" value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </label>
  )
}

function TrackRow({
  track, index, active, dragOver, onSelect, onPlay, onMove, onDelete,
  onDragStart, onDragOver, onDragLeave, onDrop, count,
}) {
  const wrapRef = useRef(null)
  const textRef = useRef(null)
  const [marquee, setMarquee] = useState(null)

  const startMarquee = () => {
    const wrap = wrapRef.current
    const text = textRef.current
    if (!wrap || !text) return
    const overflow = text.scrollWidth - wrap.clientWidth
    if (overflow > 8) {
      setMarquee({
        distance: -(overflow + 12),
        duration: Math.max(3.5, overflow / 45),
      })
    }
  }

  return (
    <div
      className={`track ${active ? 'active' : ''} ${dragOver ? 'dragOver' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onClick={onSelect}
      onDoubleClick={onPlay}
    >
      <div className="trackMain">
        <span className="trackNum">{String(index + 1).padStart(2, '0')}</span>
        <div
          ref={wrapRef}
          className="trackNameWrap"
          onMouseEnter={startMarquee}
          onMouseLeave={() => setMarquee(null)}
        >
          <span
            ref={textRef}
            className={marquee ? 'trackName marquee' : 'trackName'}
            style={marquee ? {
              '--marquee-distance': `${marquee.distance}px`,
              '--marquee-duration': `${marquee.duration}s`,
            } : undefined}
          >
            {track.file.name}
          </span>
        </div>
      </div>
      <div className="trackActions" onClick={(e) => e.stopPropagation()}>
        <button disabled={index === 0} onClick={() => onMove(index - 1)}>↑</button>
        <button disabled={index === count - 1} onClick={() => onMove(index + 1)}>↓</button>
        <button className="delete" onClick={onDelete}>×</button>
      </div>
    </div>
  )
}
