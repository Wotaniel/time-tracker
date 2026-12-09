/**
 * Запись активности OpenChamber в базу трекера.
 *
 * Активность — это работа человека в OpenChamber: с компьютера (окно на экране)
 * или через релей с телефона (сообщения в сессиях). Запуски планировщика
 * («Сторож срочного» и прочее) идут весь день и работой не являются — они
 * отбрасываются ещё при разборе сообщений.
 *
 * Отрезки берутся из истории сообщений и пересобираются заново при каждом
 * вызове: всё своё за диапазон удаляется, время, уже занятое окнами, вычитается,
 * остаток пишется. Одна и та же минута не считается дважды, а повторный вызов
 * ничего не портит.
 */

import type { ActivityEvent } from '../shared/types'
import type { DatabaseManager } from './database'
import { formatLocalDate, localDayBounds } from './db/helpers'
import { mergeIntervals, subtractIntervals, type Interval } from '../shared/intervals'
import { OPENCHAMBER_APP_NAME, type OcSegment } from '../shared/openchamber'

/** Источник отрезков — в тестах достаточно простой функции */
export interface OcSegmentSource {
  segments(fromMs: number, toMs: number): OcSegment[]
}

export interface OpenChamberSyncOptions {
  /** Сколько дней пересобрать, включая сегодняшний */
  days?: number
  /** «Сейчас», мс; подменяется в тестах */
  now?: number
  /** Промежутки, которые писать нельзя, мс: пауза трекера */
  exclude?: Interval[]
}

export interface OpenChamberSyncResult {
  segments: number
  inserted: number
  removed: number
}

export function syncOpenChamber(
  db: DatabaseManager,
  source: OcSegmentSource,
  options: OpenChamberSyncOptions = {}
): OpenChamberSyncResult {
  const now = options.now ?? Date.now()
  const days = Math.max(1, Math.min(90, options.days ?? 1))

  const startDate = new Date(now)
  startDate.setDate(startDate.getDate() - (days - 1))
  const fromMs = new Date(localDayBounds(formatLocalDate(startDate)).start).getTime()

  if (now - fromMs < 1000) {
    return { segments: 0, inserted: 0, removed: 0 }
  }

  const fromIso = new Date(fromMs).toISOString()
  const toIso = new Date(now).toISOString()

  const pause = (options.exclude ?? []).filter((range) => range.end > fromMs)

  const segments = source.segments(fromMs, now)
  const busy = mergeIntervals([
    ...db.getBusyIntervals(fromIso, toIso, { includeSynthetic: false }),
    ...pause
  ])

  const events: Omit<ActivityEvent, 'id'>[] = []
  for (const segment of segments) {
    for (const part of subtractIntervals([{ start: segment.start, end: segment.end }], busy)) {
      const duration = Math.round((part.end - part.start) / 1000)
      if (duration < 1) continue

      events.push({
        tsStart: new Date(part.start).toISOString(),
        tsEnd: new Date(part.end).toISOString(),
        duration,
        appName: OPENCHAMBER_APP_NAME,
        windowTitle: segment.title || 'Сессия OpenChamber',
        url: null,
        categoryId: null,
        isAfk: false,
        isPrivate: false,
        source: 'openchamber'
      })
    }
  }

  const { removed, inserted } = db.replaceOpenChamberEvents(fromIso, toIso, events)
  return { segments: segments.length, inserted, removed }
}
