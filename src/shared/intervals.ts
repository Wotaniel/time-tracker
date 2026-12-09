/**
 * Отрезки времени — общая арифметика для наложений.
 *
 * Нужны там, где два источника времени описывают одно и то же: окно на экране
 * и сообщения OpenChamber. Задача одна — не считать одну и ту же минуту
 * дважды, поэтому вычитаем занятое из свободного.
 *
 * Время везде в миллисекундах: внутри дня пояса не важны, а ISO-строки
 * сравнивать и резать неудобно.
 */

export interface Interval {
  start: number
  end: number
}

/**
 * Склеивает пересекающиеся и стыкующиеся отрезки, сортирует по началу.
 *
 * `toleranceMs` — считать стыком и меньшую щель. Нужно для «занятого» времени:
 * между двумя окнами щель в секунду — это переключение, а не свободное время.
 */
export function mergeIntervals(intervals: Interval[], toleranceMs = 0): Interval[] {
  const sorted = intervals
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start)

  const result: Interval[] = []
  for (const interval of sorted) {
    const last = result[result.length - 1]
    if (last && interval.start <= last.end + toleranceMs) {
      last.end = Math.max(last.end, interval.end)
      continue
    }
    result.push({ start: interval.start, end: interval.end })
  }
  return result
}

/**
 * Убирает из base всё, что занято busy.
 *
 * Возвращает куски base в том же порядке. busy может быть не отсортирован
 * и пересекаться сам с собой — сначала склеиваем.
 */
export function subtractIntervals(base: Interval[], busy: Interval[]): Interval[] {
  const taken = mergeIntervals(busy)
  const result: Interval[] = []

  for (const interval of mergeIntervals(base)) {
    let cursor = interval.start
    for (const block of taken) {
      if (block.end <= cursor) continue
      if (block.start >= interval.end) break
      if (block.start > cursor) result.push({ start: cursor, end: block.start })
      cursor = Math.max(cursor, block.end)
      if (cursor >= interval.end) break
    }
    if (cursor < interval.end) result.push({ start: cursor, end: interval.end })
  }

  return result
}
