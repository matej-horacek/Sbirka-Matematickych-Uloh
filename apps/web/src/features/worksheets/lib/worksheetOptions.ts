import type { PaperAlignment, PaperSpacing, WorksheetLayout } from '../types'

export const DEFAULT_LAYOUT: WorksheetLayout = {
  fontSizePt: 12,
  spacing: 'normal',
  showTitle: true,
  showStudentLine: true,
  numberProblems: true,
  alignment: 'vertical',
}

// Difficulty is a number on a 1..N scale. Change N here if the backend uses another range.
export const DIFFICULTY_LEVELS = [1, 2, 3, 4, 5] as const

const DIFFICULTY_LABELS = ['Velmi lehká', 'Lehká', 'Střední', 'Těžká', 'Velmi těžká']

export function difficultyLabel(level: number | null): string {
  return level === null ? 'Neurčena' : (DIFFICULTY_LABELS[level - 1] ?? `Úroveň ${level}`)
}

export const FONT_SIZE_OPTIONS = [10, 11, 12, 14].map((size) => ({
  value: size,
  label: `${size} pt`,
}))

export const SPACING_OPTIONS: { value: PaperSpacing; label: string }[] = [
  { value: 'compact', label: 'Malé' },
  { value: 'normal', label: 'Střední' },
  { value: 'airy', label: 'Velké' },
]

/** Text next to the "Zarovnání" switch. */
export const ALIGNMENT_LABELS: Record<PaperAlignment, string> = {
  vertical: 'pod sebou',
  horizontal: 'vedle sebe',
}

/** How many problems fit in one row when the alignment is horizontal. */
export const PROBLEM_COLUMNS = 3
