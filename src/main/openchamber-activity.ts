/**
 * Чтение индекса сообщений OpenChamber.
 *
 * OpenChamber (и opencode под ним) хранит все сообщения сессий в SQLite
 * `~/.config/openchamber/message-search.sqlite` — маленькая база на 40 тысяч
 * сообщений, отдельно от основного `opencode.db` на несколько гигабайт.
 * Её и читаем: только SELECT, только на чтение, соединение живёт между
 * опросами.
 *
 * Нет файла или OpenChamber ещё не запускался — просто нет активности:
 * трекер не должен падать из-за отсутствия чужой базы.
 */

import Database from 'better-sqlite3'
import { homedir } from 'os'
import { join } from 'path'
import { log } from './safe-log'
import { buildOcSegments, type OcMessage, type OcSegment } from '../shared/openchamber'

const DEFAULT_INDEX_PATH = join(homedir(), '.config', 'openchamber', 'message-search.sqlite')

/** Не долбим отсутствующий файл каждые 10 секунд */
const RETRY_MS = 60_000

export class OpenChamberSource {
  private db: Database.Database | null = null
  private lastAttempt = 0
  private loggedMissing = false

  constructor(private readonly indexPath: string = DEFAULT_INDEX_PATH) {}

  private connection(): Database.Database | null {
    if (this.db) return this.db

    const now = Date.now()
    if (now - this.lastAttempt < RETRY_MS) return null
    this.lastAttempt = now

    try {
      this.db = new Database(this.indexPath, { readonly: true, fileMustExist: true })
      this.db.pragma('busy_timeout = 2000')
      log.info('[OpenChamber] Индекс сообщений открыт:', this.indexPath)
    } catch (err) {
      this.db = null
      if (!this.loggedMissing) {
        this.loggedMissing = true
        log.warn(
          '[OpenChamber] Индекса сообщений нет — активность OpenChamber не учитывается:',
          err
        )
      }
    }

    return this.db
  }

  /** Сообщения за отрезок времени; время — мс, локальная зона не важна */
  messages(fromMs: number, toMs: number): OcMessage[] {
    const db = this.connection()
    if (!db) return []

    try {
      return db
        .prepare(`
          SELECT m.created_at AS at, COALESCE(s.title, '') AS title
          FROM messages m
          LEFT JOIN sessions s ON s.id = m.session_id
          WHERE m.created_at >= ? AND m.created_at <= ?
          ORDER BY m.created_at ASC
        `)
        .all(fromMs, toMs) as OcMessage[]
    } catch (err) {
      // База могла смениться или поймать блокировку — переоткрываем при следующем опросе
      log.warn('[OpenChamber] Не удалось прочитать индекс сообщений:', err)
      this.close()
      this.lastAttempt = Date.now()
      return []
    }
  }

  /** Отрезки работы за диапазон — без запусков планировщика */
  segments(fromMs: number, toMs: number): OcSegment[] {
    return buildOcSegments(this.messages(fromMs, toMs), { from: fromMs, to: toMs })
  }

  close(): void {
    try {
      this.db?.close()
    } catch {
      // уже закрыто или битое — молча
    }
    this.db = null
  }
}
