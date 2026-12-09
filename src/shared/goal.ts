/**
 * Рабочая цель: недельная норма и три уровня.
 *
 * Неделя считается от нормы так же, как день, только шаг крупнее: сама норма —
 * «перебор», на 5 часов меньше — «круто», на 10 — «ок». При норме 40 это ровно
 * 40 / 35 / 30, как и просил Али: 30 часов ок, 35 круто, 40 перебор.
 */

export type GoalTier = 'fine' | 'cool' | 'over'

export interface GoalTierInfo {
  tier: GoalTier
  label: string
  seconds: number
}

export const WEEKLY_GOAL_HOURS = 40

/**
 * Дневные уровни: база — норма, +1 час — «круто», +2 — «перебор».
 * При норме 6 часов это ровно 6 / 7 / 8.
 */
export type DailyTier = GoalTier | 'none'

export interface DailyTierInfo {
  tier: DailyTier
  label: string
  seconds: number
}

export const DAILY_GOAL_HOURS = 6

export function dailyGoalTiers(baseSeconds: number): DailyTierInfo[] {
  return [
    { tier: 'fine', label: 'норм', seconds: baseSeconds },
    { tier: 'cool', label: 'круто', seconds: baseSeconds + 3600 },
    { tier: 'over', label: 'перебор', seconds: baseSeconds + 2 * 3600 }
  ]
}

/** Достигнутый дневной уровень: от высшего к низшему */
export function reachedDailyTier(workedSeconds: number, baseSeconds: number): DailyTierInfo | null {
  if (baseSeconds <= 0) return null
  return dailyGoalTiers(baseSeconds).reverse().find((t) => workedSeconds >= t.seconds) ?? null
}

/**
 * Недельные уровни от высшего к низшему: норма — перебор, −5 ч — круто,
 * −10 ч — ок. Порядок важен: первый достигнутый и есть текущий уровень.
 */
export function weeklyGoalTiers(goalSeconds: number): GoalTierInfo[] {
  return [
    { tier: 'over', label: 'перебор', seconds: goalSeconds },
    { tier: 'cool', label: 'круто', seconds: Math.max(0, goalSeconds - 5 * 3600) },
    { tier: 'fine', label: 'ок', seconds: Math.max(0, goalSeconds - 10 * 3600) }
  ]
}

/** Достигнутый уровень: от высшего к низшему */
export function reachedTier(workedSeconds: number, goalSeconds: number): GoalTierInfo | null {
  if (goalSeconds <= 0) return null
  return weeklyGoalTiers(goalSeconds).find((t) => workedSeconds >= t.seconds) ?? null
}
