// @vitest-environment jsdom
/** SIM slider generates the trace required by the MobileWork push endpoint. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SimCaptcha, SimSignInChallenge } from '@deepseek-ai/dsh-mobilework-account/types'
import { SimSlider } from '../src/client/SimSlider.tsx'

afterEach(cleanup)
const captcha: SimCaptcha = {
  type: 'SLIDER',
  backgroundImage: 'data:image/jpeg;base64,bg',
  templateImage: 'data:image/png;base64,tpl',
  backgroundImageWidth: 600,
  backgroundImageHeight: 360,
  templateImageWidth: 110,
  templateImageHeight: 360,
}
it('turns a pointer drag into a serialized verification trace', () => {
  const onSolved = vi.fn<(challenge: SimSignInChallenge) => void>()
  render(<SimSlider ant="slide-1" captcha={captcha} hint="Drag" solvedHint="Ready" onSolved={onSolved} />)
  const slider = screen.getByRole('slider')
  slider.getBoundingClientRect = () => ({
    left: 0, width: 300, right: 300, top: 0, bottom: 180, height: 180, x: 0, y: 0,
    toJSON: () => ({}),
  })
  fireEvent.pointerDown(slider, { pointerId: 1, clientX: 0 })
  fireEvent.pointerMove(slider, { pointerId: 1, clientX: 150 })
  fireEvent.pointerUp(slider, { pointerId: 1, clientX: 150 })
  expect(onSolved).toHaveBeenCalledOnce()
  expect(screen.getByText('Ready')).toBeTruthy()
  const call = onSolved.mock.calls[0]
  if (call === undefined) throw new Error('expected one solved callback')
  const challenge = call[0]
  expect(challenge.ant).toBe('slide-1')
  const dog = JSON.parse(challenge.dogJson) as {
    bgImageWidth: number
    bgImageHeight: number
    templateImageWidth: number
    templateImageHeight: number
    trackList: { type: string }[]
  }
  expect(dog.bgImageWidth).toBe(600)
  expect(dog.bgImageHeight).toBe(360)
  expect(dog.templateImageWidth).toBe(110)
  expect(dog.templateImageHeight).toBe(360)
  expect(dog.trackList[0]?.type).toBe('down')
  expect(dog.trackList.at(-1)).toMatchObject({ type: 'up', x: 252 })
})
