import { describe, expect, it } from 'vitest'
import { mergeIntervals, subtractIntervals } from '../src/shared/intervals'

const m = 60_000

describe('mergeIntervals', () => {
  it('склеивает пересекающиеся и стыкующиеся отрезки', () => {
    expect(
      mergeIntervals([
        { start: 10 * m, end: 20 * m },
        { start: 15 * m, end: 25 * m },
        { start: 25 * m, end: 30 * m },
        { start: 40 * m, end: 50 * m }
      ])
    ).toEqual([
      { start: 10 * m, end: 30 * m },
      { start: 40 * m, end: 50 * m }
    ])
  })

  it('выбрасывает пустые отрезки', () => {
    expect(mergeIntervals([{ start: 5 * m, end: 5 * m }])).toEqual([])
  })
})

describe('subtractIntervals', () => {
  it('вырезает занятое и оставляет куски', () => {
    expect(
      subtractIntervals([{ start: 0, end: 60 * m }], [{ start: 10 * m, end: 20 * m }])
    ).toEqual([
      { start: 0, end: 10 * m },
      { start: 20 * m, end: 60 * m }
    ])
  })

  it('резать нечего — отдаёт отрезок целиком', () => {
    expect(
      subtractIntervals([{ start: 10 * m, end: 20 * m }], [{ start: 30 * m, end: 40 * m }])
    ).toEqual([{ start: 10 * m, end: 20 * m }])
  })

  it('снимает полностью накрытый отрезок', () => {
    expect(
      subtractIntervals([{ start: 10 * m, end: 20 * m }], [{ start: 0, end: 60 * m }])
    ).toEqual([])
  })

  it('несколько пересекающихся блоков считаются как один', () => {
    expect(
      subtractIntervals(
        [{ start: 0, end: 100 * m }],
        [
          { start: 20 * m, end: 40 * m },
          { start: 30 * m, end: 50 * m }
        ]
      )
    ).toEqual([
      { start: 0, end: 20 * m },
      { start: 50 * m, end: 100 * m }
    ])
  })
})
