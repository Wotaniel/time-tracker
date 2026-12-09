import { describe, expect, it } from 'vitest'
import { buildOcSegments, isScheduledTitle, OPENCHAMBER_GRACE_MS } from '../src/shared/openchamber'

const m = 60_000
const base = new Date('2026-12-09T08:00:00').getTime()
const at = (minutes: number): number => base + minutes * m

describe('isScheduledTitle', () => {
  it('узнаёт запуск планировщика по дате в конце заголовка', () => {
    expect(isScheduledTitle('Сторож срочного 2026-12-09 11:05')).toBe(true)
    expect(isScheduledTitle('Изучение пространств 2026-12-09 10:10')).toBe(true)
  })

  it('обычная сессия — не планировщик', () => {
    expect(isScheduledTitle('[PR-160] Аудит компонентов дизайн-агента')).toBe(false)
    expect(isScheduledTitle('Цели недели и парсинг активности')).toBe(false)
  })
})

describe('buildOcSegments', () => {
  const to = at(120)

  it('сообщения ближе допуска — один отрезок', () => {
    const segments = buildOcSegments(
      [
        { at: at(10), title: 'Работа' },
        { at: at(15), title: 'Работа' },
        { at: at(20), title: 'Работа' }
      ],
      { from: at(0), to }
    )

    expect(segments).toHaveLength(1)
    expect(segments[0].start).toBe(at(10))
    expect(segments[0].end).toBe(at(20) + OPENCHAMBER_GRACE_MS)
  })

  it('долгая пауза делит работу на два отрезка', () => {
    const segments = buildOcSegments(
      [
        { at: at(10), title: 'Работа' },
        { at: at(60), title: 'Другая сессия' }
      ],
      { from: at(0), to }
    )

    expect(segments.map((s) => [s.start, s.end])).toEqual([
      [at(10), at(10) + OPENCHAMBER_GRACE_MS],
      [at(60), at(60) + OPENCHAMBER_GRACE_MS]
    ])
    expect(segments[1].title).toBe('Другая сессия')
  })

  it('отрезок не выходит за «сейчас»', () => {
    const segments = buildOcSegments([{ at: to - m, title: 'Работа' }], { from: at(0), to })
    expect(segments[0].end).toBe(to)
  })

  it('запуски планировщика не считаются работой человека', () => {
    const segments = buildOcSegments(
      [
        { at: at(10), title: 'Работа' },
        { at: at(12), title: 'Сторож срочного 2026-12-09 08:00' },
        { at: at(70), title: 'Свежесть репо (ежечасно) 2026-12-09 09:00' }
      ],
      { from: at(0), to }
    )

    expect(segments).toHaveLength(1)
    expect(segments[0].start).toBe(at(10))
  })

  it('пустая история — пусто', () => {
    expect(buildOcSegments([], { from: at(0), to })).toEqual([])
  })

})
