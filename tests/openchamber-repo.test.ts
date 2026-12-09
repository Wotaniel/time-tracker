import { describe, expect, it } from 'vitest'
import { createTestDb, at } from './setup-db'
import { EventRepository } from '../src/main/db/event-repository'
import { OPENCHAMBER_APP_NAME } from '../src/shared/openchamber'

/** Событие OpenChamber в тех же единицах, что пишет sync */
function ocEvent(startIso: string, endIso: string, title = 'Сессия') {
  return {
    tsStart: startIso,
    tsEnd: endIso,
    duration: Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000),
    appName: OPENCHAMBER_APP_NAME,
    windowTitle: title,
    url: null,
    categoryId: null,
    isAfk: false,
    isPrivate: false
  }
}

describe('replaceOpenChamberEvents', () => {
  it('вставляет отрезки и подрезает AFK вокруг работы', () => {
    const db = createTestDb()
    const events = new EventRepository(db)

    events.insertEvent({
      tsStart: at(0, 9),
      tsEnd: at(0, 12),
      duration: 3 * 3600,
      appName: 'AFK',
      windowTitle: 'Away from keyboard',
      isAfk: true,
      isPrivate: false
    })

    const result = events.replaceOpenChamberEvents(at(0, 9), at(0, 12), [
      ocEvent(at(0, 9, 30), at(0, 10, 0))
    ])
    expect(result.inserted).toBe(1)

    const day = events.getEventsByDay(new Date(at(0, 12)).toISOString().slice(0, 10))
    const afk = day.filter((e) => e.isAfk).map((e) => [e.tsStart, e.tsEnd])
    expect(afk).toEqual([
      [at(0, 9), at(0, 9, 30)],
      [at(0, 10), at(0, 12)]
    ])

    const oc = day.filter((e) => e.appName === OPENCHAMBER_APP_NAME)
    expect(oc).toHaveLength(1)
    expect(oc[0].duration).toBe(30 * 60)
    expect(oc[0].source).toBe('openchamber')
    db.close()
  })

  it('повторный вызов не плодит дубли и двигает куски AFK', () => {
    const db = createTestDb()
    const events = new EventRepository(db)

    events.insertEvent({
      tsStart: at(0, 9),
      tsEnd: at(0, 12),
      duration: 3 * 3600,
      appName: 'AFK',
      windowTitle: 'Away from keyboard',
      isAfk: true,
      isPrivate: false
    })

    events.replaceOpenChamberEvents(at(0, 9), at(0, 12), [ocEvent(at(0, 9, 30), at(0, 10, 0))])
    events.replaceOpenChamberEvents(at(0, 9), at(0, 12), [ocEvent(at(0, 9, 30), at(0, 10, 30))])

    const date = new Date(at(0, 12)).toISOString().slice(0, 10)
    const day = events.getEventsByDay(date)

    const oc = day.filter((e) => e.appName === OPENCHAMBER_APP_NAME)
    expect(oc).toHaveLength(1)
    expect(oc[0].duration).toBe(3600)

    const afkSeconds = day.filter((e) => e.isAfk).reduce((sum, e) => sum + e.duration, 0)
    expect(afkSeconds).toBe(3 * 3600 - 3600)
    db.close()
  })

  it('не трогает событие живого окна OpenChamber', () => {
    const db = createTestDb()
    const events = new EventRepository(db)

    // Окно OpenChamber на экране — обычный трекинг, другой источник
    events.insertEvent({
      tsStart: at(0, 10),
      tsEnd: at(0, 11),
      duration: 3600,
      appName: OPENCHAMBER_APP_NAME,
      windowTitle: 'Цели недели и парсинг активности — OpenChamber',
      isAfk: false,
      isPrivate: false
    })

    events.replaceOpenChamberEvents(at(0, 9), at(0, 12), [ocEvent(at(0, 11), at(0, 12))])

    const day = events.getEventsByDay(new Date(at(0, 12)).toISOString().slice(0, 10))
    const windowEvents = day.filter((e) => e.source === 'window')
    expect(windowEvents).toHaveLength(1)
    expect(windowEvents[0].duration).toBe(3600)
    db.close()
  })
})

describe('getBusyIntervals', () => {
  it('не берёт AFK; синтетический слой можно исключить', () => {
    const db = createTestDb()
    const events = new EventRepository(db)

    events.insertEvent({
      tsStart: at(0, 10),
      tsEnd: at(0, 11),
      duration: 3600,
      appName: 'Figma',
      windowTitle: 'Design',
      isAfk: false,
      isPrivate: false
    })
    events.replaceOpenChamberEvents(at(0, 11), at(0, 12), [ocEvent(at(0, 11), at(0, 12))])
    events.insertEvent({
      tsStart: at(0, 12),
      tsEnd: at(0, 13),
      duration: 3600,
      appName: 'AFK',
      windowTitle: 'Away from keyboard',
      isAfk: true,
      isPrivate: false
    })

    expect(events.getBusyIntervals(at(0, 0), at(0, 23))).toEqual([
      {
        start: new Date(at(0, 10)).getTime(),
        end: new Date(at(0, 12)).getTime()
      }
    ])

    expect(
      events.getBusyIntervals(at(0, 0), at(0, 23), { includeSynthetic: false })
    ).toEqual([{ start: new Date(at(0, 10)).getTime(), end: new Date(at(0, 11)).getTime() }])
    db.close()
  })

  it('щель короче минуты считает занятой', () => {
    const db = createTestDb()
    const events = new EventRepository(db)

    events.insertEvent({
      tsStart: at(0, 10),
      tsEnd: at(0, 10, 20),
      duration: 20 * 60,
      appName: 'Figma',
      windowTitle: 'Design',
      isAfk: false,
      isPrivate: false
    })
    events.insertEvent({
      tsStart: at(0, 10, 20),
      tsEnd: at(0, 10, 40),
      duration: 20 * 60,
      appName: 'Slack',
      windowTitle: 'Chat',
      isAfk: false,
      isPrivate: false
    })

    const busy = events.getBusyIntervals(at(0, 0), at(0, 23))
    expect(busy).toHaveLength(1)
    db.close()
  })
})
