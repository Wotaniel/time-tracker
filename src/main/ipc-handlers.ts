import { ipcMain, dialog, BrowserWindow, app, clipboard } from 'electron'
import { writeFileSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { DatabaseManager } from './database'
import type { TrackingEngine } from './tracking-engine'
import type { AFKDetector } from './afk-detector'
import type { TrackingHealth } from './tracking-health'
import { getAppIcon } from './app-icons'
import { validateDate } from './validation'
import { getCalendarDay } from './calendar'
import { buildPeriodReport } from '../shared/report'
import { WEEKLY_GOAL_HOURS } from '../shared/goal'
import { mergeMeetings, meetingSeconds } from '../shared/meetings'
import { IPC_CHANNELS, type Category, type CategoryRule, type TagTargetType, type TagType } from '../shared/types'

/**
 * Регистрирует все IPC handlers.
 * Renderer вызывает через window.api → ipcRenderer.invoke → ipcMain.handle.
 *
 * Важно: данные приходят из renderer (недоверенный контекст),
 * поэтому валидируем на стороне main.
 */
export function registerIpcHandlers(
  db: DatabaseManager,
  tracker: TrackingEngine,
  afkDetector: AFKDetector,
  trackingHealth: TrackingHealth
): void {
  // ─── Tracking ────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.TRACKING_GET_CURRENT, () => {
    return tracker.getCurrentActivity()
  })

  ipcMain.handle(IPC_CHANNELS.TRACKING_PAUSE, () => {
    tracker.pause()
  })

  ipcMain.handle(IPC_CHANNELS.TRACKING_RESUME, () => {
    tracker.resume()
  })

  // ─── Activities ───────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_DAY, (_event, date: string) => {
    validateDate(date)
    return db.getEventsByDay(date)
  })

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_RANGE, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getEventsByRange(from, to)
  })

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_SUMMARY, (_event, date: string) => {
    validateDate(date)
    return db.getDaySummary(date)
  })

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_SUMMARY_DETAILED, (_event, date: string) => {
    validateDate(date)
    return db.getDaySummaryDetailed(date)
  })

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_AFK_TIME, (_event, date: string) => {
    validateDate(date)
    return db.getAfkTimeForDay(date)
  })

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_DAY_COVERAGE, (_event, date: string) => {
    validateDate(date)
    return db.getDayCoverage(date)
  })

  ipcMain.handle(IPC_CHANNELS.ACTIVITIES_GET_UNTAGGED, (_event, date: string) => {
    validateDate(date)
    return db.getUntagged(date)
  })

  ipcMain.handle(IPC_CHANNELS.MEETINGS_GET_DAY, (_event, date: string) => {
    validateDate(date)
    return db.getMeetingsByDay(date)
  })

  ipcMain.handle(IPC_CHANNELS.CALENDAR_GET_DAY, async (_event, date: string) => {
    validateDate(date)
    // По умолчанию выключено: AppleScript к Calendar может идти минутами,
    // а приложение не должно из-за этого плодить процессы
    if (db.getSetting('calendarEnabled') !== 'true') {
      // Отдельная причина, чтобы окно не держало старый план после выключения
      return { available: false, reason: 'disabled' as const, events: [] }
    }
    return getCalendarDay(date)
  })

  ipcMain.handle(IPC_CHANNELS.MEETINGS_GET_RANGE, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getMeetingsByRange(from, to)
  })

  // ─── Categories ───────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.CATEGORIES_GET_ALL, () => {
    return db.getAllCategories()
  })

  ipcMain.handle(IPC_CHANNELS.CATEGORIES_UPSERT, (_event, category: Partial<Category>) => {
    if (category.name !== undefined && (category.name.length === 0 || category.name.length > 100)) {
      throw new Error('Category name must be 1-100 characters')
    }
    return db.upsertCategory(category)
  })

  ipcMain.handle(IPC_CHANNELS.CATEGORIES_DELETE, (_event, id: number) => {
    db.deleteCategory(id)
  })

  // ─── Category Rules ──────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.RULES_GET_ALL, () => {
    return db.getCategoryRules()
  })

  ipcMain.handle(IPC_CHANNELS.RULES_UPSERT, (_event, rule: Partial<CategoryRule>) => {
    if (rule.matchType !== undefined) {
      assertRuleMatchType(rule.matchType)
    }
    // ReDoS protection: limit regex pattern length
    if (rule.value !== undefined && rule.value.length > 500) {
      throw new Error('Rule value must be at most 500 characters')
    }
    if (rule.field !== undefined) {
      assertRuleField(rule.field)
    }
    return db.upsertRule(rule)
  })

  ipcMain.handle(IPC_CHANNELS.RULES_DELETE, (_event, id: number) => {
    db.deleteRule(id)
  })

  ipcMain.handle(IPC_CHANNELS.RULES_GET_USAGE, (_event, date: string) => {
    validateDate(date)
    return db.getRuleUsage(date)
  })

  // ─── Settings ─────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, (_event, key: string) => {
    assertSettingKey(key)
    const value = db.getSetting(key)
    // Пытаемся распарсить JSON, если есть — возвращаем объект, иначе строку
    if (value === null) return null
    try {
      return JSON.parse(value)
    } catch {
      return value
    }
  })

  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_SET,
    (_event, key: string, value: unknown) => {
      assertSettingKey(key)
      const serialized = typeof value === 'string' ? value : JSON.stringify(value)
      db.setSetting(key, serialized)
      // Handle special settings
      if (key === 'autostart') {
        app.setLoginItemSettings({ openAtLogin: value === true || value === 'true' })
      }
      if (key === 'excludedApps') {
        tracker.loadExcludedApps()
      }
      if (key === 'idleThreshold') {
        const sec = typeof value === 'number' ? value : parseInt(String(value)) || 60
        afkDetector.setIdleThreshold(sec)
      }
    }
  )

  // ─── Отчёт текстом ─────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.REPORT_COPY_WEEK, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)

    const events = db.getEventsByRange(from, to)
    const activeSeconds = events.filter((e) => !e.isAfk).reduce((sum, e) => sum + e.duration, 0)
    const afkSeconds = events.filter((e) => e.isAfk).reduce((sum, e) => sum + e.duration, 0)

    const workByDay = db.getWorkByDay(from, to)
    const meetings = mergeMeetings(db.getMeetingsByRange(from, to))
    const weekGoalMinutes = db.getSetting('weeklyWorkGoal')
    const weekGoalSeconds = (weekGoalMinutes ? parseInt(weekGoalMinutes) || 0 : WEEKLY_GOAL_HOURS * 60) * 60
    const dayGoalMinutes = db.getSetting('dailyWorkGoal')
    const dayGoalSeconds = (dayGoalMinutes ? parseInt(dayGoalMinutes) || 0 : 0) * 60

    const text = buildPeriodReport({
      from,
      to,
      activeSeconds,
      workSeconds: workByDay.reduce((sum, day) => sum + day.seconds, 0),
      meetingSeconds: meetings.reduce((sum, meeting) => sum + meetingSeconds(meeting), 0),
      afkSeconds,
      weekGoalSeconds,
      dayGoalSeconds,
      workByDay,
      topApps: db.getTopApps(from, to, 5).map((app) => ({
        appName: app.appName,
        totalTime: app.totalTime
      })),
      tasks: db
        .getTaskStats(from, to)
        .slice(0, 5)
        .map((task) => ({ taskKey: task.taskKey, seconds: task.seconds }))
    })

    clipboard.writeText(text)
    return text
  })

  // ─── Export ────────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.EXPORT_CSV, async (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    const events = db.getEventsByRange(from, to)

    // CSV заголовок
    const header =
      'ts_start,ts_end,duration_sec,app_name,window_title,url,is_afk,is_private\n'
    const rows = events.map((e) =>
      [
        e.tsStart,
        e.tsEnd,
        e.duration.toString(),
        csvEscape(e.appName),
        csvEscape(e.windowTitle),
        csvEscape(e.url ?? ''),
        e.isAfk ? '1' : '0',
        e.isPrivate ? '1' : '0'
      ].join(',')
    )

    const csv = header + rows.join('\n')

    // Сохраняем в Downloads
    const downloadsDir = join(homedir(), 'Downloads')
    const fileName = `timetracker_export_${from}_${to}.csv`
    const filePath = join(downloadsDir, fileName)
    writeFileSync(filePath, csv, 'utf-8')

    // Показываем диалог сохранения для подтверждения
    const focusedWindow = BrowserWindow.getFocusedWindow()
    if (focusedWindow) {
      dialog.showMessageBox(focusedWindow, {
        type: 'info',
        title: 'Export Complete',
        message: `Exported ${events.length} events`,
        detail: `Saved to: ${filePath}`
      })
    }

    return filePath
  })

  ipcMain.handle(IPC_CHANNELS.EXPORT_JSON, async (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    const events = db.getEventsByRange(from, to)

    const data = {
      exportedAt: new Date().toISOString(),
      dateRange: { from, to },
      eventCount: events.length,
      events: events.map((e) => ({
        tsStart: e.tsStart,
        tsEnd: e.tsEnd,
        durationSec: e.duration,
        appName: e.appName,
        appBundle: e.appBundleId,
        windowTitle: e.windowTitle,
        url: e.url ?? null,
        categoryId: e.categoryId,
        isAfk: e.isAfk,
        isPrivate: e.isPrivate
      }))
    }

    const json = JSON.stringify(data, null, 2)

    const downloadsDir = join(homedir(), 'Downloads')
    const fileName = `timetracker_export_${from}_${to}.json`
    const filePath = join(downloadsDir, fileName)
    writeFileSync(filePath, json, 'utf-8')

    const focusedWindow = BrowserWindow.getFocusedWindow()
    if (focusedWindow) {
      dialog.showMessageBox(focusedWindow, {
        type: 'info',
        title: 'Export Complete',
        message: `Exported ${events.length} events`,
        detail: `Saved to: ${filePath}`
      })
    }

    return filePath
  })

  // ─── Stats ─────────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.STATS_GET_DAILY, (_event, days: number) => {
    const safeDays = Math.min(Math.max(days || 7, 1), 90)
    return db.getDailyStats(safeDays)
  })

  ipcMain.handle(IPC_CHANNELS.STATS_GET_DAILY_RANGE, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getDailyStatsRange(from, to)
  })

  ipcMain.handle(
    IPC_CHANNELS.STATS_GET_TOP_APPS,
    (_event, from: string, to: string, limit?: number) => {
      validateDate(from)
      validateDate(to)
      return db.getTopApps(from, to, limit ?? 10)
    }
  )

  ipcMain.handle(IPC_CHANNELS.STATS_GET_HEATMAP, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getHeatmap(from, to)
  })

  ipcMain.handle(IPC_CHANNELS.STATS_GET_TAG_STATS, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getTagStats(from, to)
  })

  ipcMain.handle(IPC_CHANNELS.STATS_GET_WORK, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getWorkStats(from, to)
  })

  ipcMain.handle(IPC_CHANNELS.STATS_GET_TASKS, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getTaskStats(from, to)
  })

  ipcMain.handle(IPC_CHANNELS.STATS_GET_WORK_BY_DAY, (_event, from: string, to: string) => {
    validateDate(from)
    validateDate(to)
    return db.getWorkByDay(from, to)
  })

  // ─── App icons ───────────────────────────────────────────────

  ipcMain.handle(
    IPC_CHANNELS.APPS_GET_ICON,
    async (_event, appName: string, bundleId?: string) => {
      return getAppIcon(appName, bundleId)
    }
  )

  // ─── App Tags (manual work/neutral/distracting) ────────────────

  ipcMain.handle(IPC_CHANNELS.TAGS_GET_ALL, () => {
    return db.getAllAppTags()
  })

  ipcMain.handle(
    IPC_CHANNELS.TAGS_SET,
    (_event, targetType: string, targetKey: string, tag: string) => {
      assertTagTargetType(targetType)
      assertTagType(tag)
      if (!targetKey || targetKey.length > 500) {
        throw new Error('targetKey must be 1-500 characters')
      }
      return db.setAppTag(targetType, targetKey, tag)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TAGS_DELETE,
    (_event, targetType: string, targetKey: string) => {
      assertTagTargetType(targetType)
      if (!targetKey || targetKey.length > 500) {
        throw new Error('targetKey must be 1-500 characters')
      }
      db.deleteAppTag(targetType, targetKey)
    }
  )

  // ─── Tracking health ─────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.HEALTH_GET_STATUS, () => {
    return trackingHealth.getStatus()
  })

  ipcMain.handle(IPC_CHANNELS.HEALTH_OPEN_ACCESSIBILITY_SETTINGS, () => {
    trackingHealth.openAccessibilitySettings()
  })
}

// ─── Validation helpers ────────────────────────────────────────

/**
 * Whitelist разрешённых ключей настроек.
 * Без этого renderer мог записать произвольный key в settings таблицу.
 */
const ALLOWED_SETTING_KEYS = new Set([
  'autostart',
  'excludedApps',
  'idleThreshold',
  'dailyWorkGoal',
  'primaryCity',
  'secondaryCity',
  'weeklyWorkGoal',
  'calendarEnabled',
])

function assertSettingKey(key: string): void {
  if (!ALLOWED_SETTING_KEYS.has(key)) {
    throw new Error(`Unknown setting key: "${key}". Allowed: ${[...ALLOWED_SETTING_KEYS].join(', ')}`)
  }
}

/**
 * Валидация targetType для тегов — принимает только 'app' | 'domain'.
 */
function assertTagTargetType(targetType: string): asserts targetType is TagTargetType {
  if (targetType !== 'app' && targetType !== 'domain') {
    throw new Error(`Invalid targetType: "${targetType}". Expected "app" or "domain".`)
  }
}

/**
 * Валидация тега — принимает только work/neutral/distracting.
 */
function assertTagType(tag: string): asserts tag is TagType {
  if (tag !== 'work' && tag !== 'neutral' && tag !== 'distracting') {
    throw new Error(`Invalid tag: "${tag}". Expected "work", "neutral", or "distracting".`)
  }
}

const ALLOWED_RULE_FIELDS = new Set(['app_name', 'window_title', 'url', 'app_bundle'])
const ALLOWED_RULE_MATCH_TYPES = new Set(['equals', 'contains', 'startsWith', 'regex'])

function assertRuleField(field: string): asserts field is CategoryRule['field'] {
  if (!ALLOWED_RULE_FIELDS.has(field)) {
    throw new Error(`Invalid rule field: "${field}". Allowed: ${[...ALLOWED_RULE_FIELDS].join(', ')}`)
  }
}

function assertRuleMatchType(matchType: string): asserts matchType is CategoryRule['matchType'] {
  if (!ALLOWED_RULE_MATCH_TYPES.has(matchType)) {
    throw new Error(`Invalid matchType: "${matchType}". Allowed: ${[...ALLOWED_RULE_MATCH_TYPES].join(', ')}`)
  }
}


function csvEscape(value: string): string {
  // Если содержит запятую, кавычку или перевод строки — оборачиваем в кавычки
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}
