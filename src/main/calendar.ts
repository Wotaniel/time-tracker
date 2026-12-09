import { execFile } from 'child_process'
import { log } from './safe-log'

/**
 * Запланированные встречи из Calendar.app — локально, без сети.
 *
 * Calendar.app отвечает медленно: перебор календарей через AppleScript может
 * занять десятки секунд. Поэтому запуск с таймаутом, кэш на 10 минут и
 * отдельный признак «не удалось получить» — приложение не должно зависать
 * и молча ждать, как это было с active-win.
 */

export interface CalendarEvent {
  title: string
  /** ISO 8601 */
  start: string
  end: string
}

export type CalendarFailure = 'permission' | 'timeout' | 'error' | 'disabled'

export interface CalendarDay {
  /** false — нет разрешения на автоматизацию или Calendar не ответил */
  available: boolean
  /** Почему не получилось: для подсказки в настройках */
  reason?: CalendarFailure
  events: CalendarEvent[]
}

/**
 * Перебор событий в Calendar.app — это полный обход истории календарей, а не
 * запрос по индексу: на двух гугловых календарях один день идёт 20–90 секунд.
 * Старые 20 секунд отсекали почти каждый живой запрос, поэтому плана на ленте
 * не было вовсе. Держим запас, чтобы запрос доживал до ответа.
 */
const TIMEOUT_MS = 90_000
const CACHE_TTL_MS = 10 * 60_000
/**
 * После таймаута не долбим Calendar каждую минуту: перебор событий там
 * может идти минутами, и повторный запуск только плодит зависшие osascript.
 */
const FAILURE_TTL_MS = 15 * 60_000

const cache = new Map<string, { at: number; day: CalendarDay }>()
/** Запрос на ту же дату уже идёт — второй osascript не запускаем */
const pending = new Map<string, Promise<CalendarDay>>()

/**
 * Дату собираем из чисел, а не строкой.
 *
 * Было `date "2026-12-09"` — и в локали en_RU AppleScript разобрал её как
 * 2015-06-18: календарь молча искал события не в тот день, поэтому плана
 * на ленте не было вовсе. `day of d1` сбрасываем в 1 до смены месяца, иначе
 * 31-е число не даст поставить короткий месяц.
 */
const SCRIPT = (dateISO: string): string => {
  const [year, month, day] = dateISO.split('-').map(Number)
  return `
set d1 to current date
set day of d1 to 1
set year of d1 to ${year}
set month of d1 to ${month}
set day of d1 to ${day}
set hours of d1 to 0
set minutes of d1 to 0
set seconds of d1 to 0
set d2 to d1 + 1 * days
set out to ""
tell application "Calendar"
  repeat with c in calendars
    try
      -- Берём события, начинающиеся в этот день. Пересечение с днём
      -- (start date < d2 and end date > d1) точнее, но Calendar обходит
      -- историю целиком и такой запрос идёт втрое дольше.
      set evs to (every event of c whose start date ≥ d1 and start date < d2)
      repeat with e in evs
        set out to out & (summary of e) & "|" & ((start date of e) as «class isot» as string) & "|" & ((end date of e) as «class isot» as string) & linefeed
      end repeat
    end try
  end repeat
end tell
return out
`
}

function parse(output: string): CalendarEvent[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [title, start, end] = line.split('|')
      if (!start || !end) return []
      return [{ title: title || '(без названия)', start, end }]
    })
}

export function getCalendarDay(dateISO: string, force = false): Promise<CalendarDay> {
  const cached = cache.get(dateISO)
  if (cached && !force) {
    const ttl = cached.day.available ? CACHE_TTL_MS : FAILURE_TTL_MS
    if (Date.now() - cached.at < ttl) return Promise.resolve(cached.day)
  }

  // Окно перезапрашивает календарь по таймеру: пока прошлый osascript ещё
  // считает, второй запускать нельзя — Calendar.app от параллельных запросов
  // ставит AppleEvent в очередь и отваливается по своему таймауту.
  const running = pending.get(dateISO)
  if (running) return running

  const request = readDay(dateISO)
    .then((day) => {
      log.info(
        `[Calendar] ${dateISO}: событий ${day.events.length}${day.available ? '' : `, не прочитан (${day.reason})`}`
      )
      cache.set(dateISO, { at: Date.now(), day })
      return day
    })
    .finally(() => pending.delete(dateISO))

  pending.set(dateISO, request)
  return request
}

function readDay(dateISO: string): Promise<CalendarDay> {
  return new Promise<CalendarDay>((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-e', SCRIPT(dateISO)],
      { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          const stderr = (err as { stderr?: string }).stderr ?? ''
          const killed = (err as { killed?: boolean }).killed === true
          const reason: CalendarFailure = killed
            ? 'timeout'
            : /-1743|not authori[sz]ed/i.test(stderr)
              ? 'permission'
              : 'error'
          // Полный текст важен: -1743 значит «нет разрешения на автоматизацию»,
          // и это лечится одним тумблером, а не поиском бага
          log.warn(
            `[Calendar] не удалось прочитать календарь (${reason}):`,
            stderr.split('\n')[0] || err.message.split('\n')[0]
          )
          resolve({ available: false, reason, events: [] })
          return
        }
        resolve({ available: true, events: parse(stdout) })
      }
    )
  })
}
