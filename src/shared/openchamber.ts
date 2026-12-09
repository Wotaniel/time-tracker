/**
 * Активность OpenChamber по истории сообщений.
 *
 * Трекер видит только активное окно на Mac. Когда работа идёт с телефона или
 * сессия крутится в фоне (а окно давно другое), ни одно окно не меняется,
 * и день выглядит пустым. OpenChamber складывает все сообщения сессий в индекс
 * `~/.config/openchamber/message-search.sqlite`; по их времени видно, когда
 * человек действительно работал.
 *
 * Запуски по расписанию («Сторож срочного 2026-12-09 11:05») пишут сообщения
 * без человека, поэтому сессии с датой и временем в конце заголовка
 * отбрасываются: иначе фоновая автоматика считалась бы работой круглые сутки.
 */

/** Имя приложения в событиях: по нему потом ставится тег «работа» */
export const OPENCHAMBER_APP_NAME = 'OpenChamber'

/**
 * Сколько времени после последнего сообщения считаем работу идущей.
 * Ассистент отвечает шагами с паузами до нескольких минут — 10 минут
 * не дают отрезку рваться посреди одного ответа.
 */
export const OPENCHAMBER_GRACE_MS = 10 * 60_000

/** Заголовок сессии, запущенной планировщиком: «… 2026-12-09 11:05» */
const SCHEDULE_STAMP = / \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/

export interface OcMessage {
  /** Время сообщения, мс */
  at: number
  /** Заголовок сессии, в которой оно написано */
  title: string
}

export interface OcSegment {
  start: number
  end: number
  title: string
}

/** Сессия запущена планировщиком OpenChamber, а не человеком */
export function isScheduledTitle(title: string): boolean {
  return SCHEDULE_STAMP.test(title.trim())
}

/**
 * Склеивает сообщения в отрезки работы.
 *
 * Берём только сессии, где писал человек: запуски планировщика идут весь день
 * и работой не являются, поэтому в активность не попадают вовсе.
 *
 * Отрезок начинается с сообщения и живёт до последнего сообщения плюс допуск,
 * но не дальше `to` (сейчас). Сообщения ближе допуска друг к другу — один
 * отрезок: человек писал, читал ответ, снова писал.
 */
export function buildOcSegments(
  messages: OcMessage[],
  options: { from: number; to: number; graceMs?: number }
): OcSegment[] {
  const graceMs = options.graceMs ?? OPENCHAMBER_GRACE_MS
  const wanted = messages.filter(
    (message) =>
      message.at >= options.from && message.at <= options.to && !isScheduledTitle(message.title)
  )

  const sorted = [...wanted].sort((a, b) => a.at - b.at)
  const segments: OcSegment[] = []
  for (const message of sorted) {
    const end = Math.min(options.to, message.at + graceMs)
    const last = segments[segments.length - 1]

    if (last && message.at <= last.end) {
      last.end = Math.max(last.end, end)
      last.title = message.title
      continue
    }

    segments.push({ start: message.at, end, title: message.title })
  }

  return segments
}
