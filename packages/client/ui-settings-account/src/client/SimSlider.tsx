/** Interactive MobileWork slider challenge renderer. */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { SimCaptcha, SimSignInChallenge } from '@deepseek-ai/dsh-mobilework-account/types'
import css from './SignInDialog.module.css'

interface TrackPoint {
  readonly x: number
  readonly y: number
  readonly type: 'down' | 'move' | 'up'
  readonly t: number
}

const VISUAL_WIDTH = 300
const HANDLE_WIDTH = 48
const MAX_POSITION = VISUAL_WIDTH - HANDLE_WIDTH

/** @param props - challenge payload, solved callback, and localized copy. @returns draggable slider challenge. */
export function SimSlider({ ant, captcha, hint, solvedHint, onSolved }: {
  /** One-time slider identifier sent back as `ant`. */
  ant: string
  /** Slider images and natural dimensions returned by the push endpoint. */
  captcha: SimCaptcha
  /** Localized instruction rendered before the slider is solved. */
  hint: string
  /** Localized confirmation rendered after a trace is generated. */
  solvedHint: string
  /** @param challenge - serialized trace ready for the sign-in request. */
  onSolved: (challenge: SimSignInChallenge) => void
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [solved, setSolved] = useState(false)
  const startRef = useRef(0)
  const pointsRef = useRef<TrackPoint[]>([])
  const bgWidth = captcha.backgroundImageWidth ?? 600
  const bgHeight = captcha.backgroundImageHeight ?? 360
  const scale = bgWidth / VISUAL_WIDTH
  const templateWidth = visualWidth(captcha.templateImageWidth ?? 110, bgWidth, VISUAL_WIDTH)
  const visualHeight = VISUAL_WIDTH * bgHeight / bgWidth

  const addPoint = (visual: number, type: TrackPoint['type']): void => {
    pointsRef.current = [...pointsRef.current, {
      x: Math.round(visual * scale),
      y: 0,
      type,
      t: Date.now() - startRef.current,
    }]
  }
  const finish = (visual: number): void => {
    addPoint(visual, 'up')
    const dogJson = JSON.stringify({
      bgImageWidth: bgWidth,
      bgImageHeight: bgHeight,
      templateImageWidth: captcha.templateImageWidth ?? 110,
      templateImageHeight: captcha.templateImageHeight ?? 360,
      startTime: new Date(startRef.current).toISOString(),
      stopTime: new Date().toISOString(),
      trackList: pointsRef.current,
    })
    setSolved(true)
    onSolved({ ant, dogJson })
  }
  const positionFromPointer = (event: PointerEvent<HTMLDivElement>): number => {
    const bounds = trackRef.current?.getBoundingClientRect()
    if (bounds === undefined || bounds.width === 0) return position
    const raw = event.clientX - bounds.left - HANDLE_WIDTH / 2
    return Math.max(0, Math.min(MAX_POSITION, raw * VISUAL_WIDTH / bounds.width))
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (trackRef.current?.setPointerCapture !== undefined) trackRef.current.setPointerCapture(event.pointerId)
    startRef.current = Date.now()
    pointsRef.current = [{ x: 0, y: 0, type: 'down', t: 0 }]
    setSolved(false)
    setDragging(true)
    setPosition(0)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!dragging) return
    const next = positionFromPointer(event)
    setPosition(next)
    addPoint(next, 'move')
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (!dragging) return
    const next = positionFromPointer(event)
    setPosition(next)
    setDragging(false)
    finish(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      if (startRef.current === 0) {
        startRef.current = Date.now()
        pointsRef.current = [{ x: 0, y: 0, type: 'down', t: 0 }]
      }
      const delta = event.key === 'ArrowRight' ? 8 : -8
      const next = Math.max(0, Math.min(MAX_POSITION, position + delta))
      setPosition(next)
      addPoint(next, 'move')
      return
    }
    if (event.key === 'Enter' && startRef.current !== 0 && !solved) {
      event.preventDefault()
      finish(position)
    }
  }

  return <div className={css.slider}>
    <div className={css.sliderCanvas} style={{ aspectRatio: `${String(bgWidth)} / ${String(bgHeight)}` }}>
      <img className={css.sliderBackground} src={captcha.backgroundImage} alt="" />
      <img className={css.sliderTemplate} src={captcha.templateImage} alt="" draggable={false}
        style={{ width: `${String(templateWidth)}px`, height: `${String(visualHeight)}px`, transform: `translateX(${String(position)}px)` }} />
    </div>
    <div ref={trackRef} className={css.sliderTrack} data-sim-slider data-dragging={dragging ? 'true' : undefined}
      role="slider" tabIndex={0}
      aria-label={hint} aria-valuemin={0} aria-valuemax={MAX_POSITION} aria-valuenow={Math.round(position)}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp} onKeyDown={onKeyDown}>
      <div className={css.sliderTrackFill} style={{ width: `${String(position + HANDLE_WIDTH / 2)}px` }} />
      <div className={css.sliderHandle} style={{ transform: `translateX(${String(position)}px)` }} />
    </div>
    <p className={css.sliderHint}>{solved ? solvedHint : hint}</p>
  </div>
}

function visualWidth(naturalWidth: number, naturalBackgroundWidth: number, width: number): number {
  return width * naturalWidth / naturalBackgroundWidth
}
