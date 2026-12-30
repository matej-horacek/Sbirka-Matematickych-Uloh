import type { ProblemEditorDraft } from '@/features/editor/types'
import type { PaperSpacing, WorksheetLayout } from '../types'
import { PROBLEM_COLUMNS } from './worksheetOptions'

// A4 portrait. The sheet is laid out in real millimetres, so what the editor
// shows is the same size the browser (or a later PDF export) prints.
export const PAGE_WIDTH_MM = 210
export const PAGE_HEIGHT_MM = 297
export const MARGIN_X_MM = 20
export const MARGIN_Y_MM = 18

const PX_PER_MM = 96 / 25.4 // CSS: 1in = 96px = 25.4mm

export const PAGE_WIDTH_PX = PAGE_WIDTH_MM * PX_PER_MM

/** The height one page has for content, margins taken off. */
export const CONTENT_HEIGHT_PX = (PAGE_HEIGHT_MM - 2 * MARGIN_Y_MM) * PX_PER_MM

// The sheet is always set in the font KaTeX uses for formulas, so text and maths
// look like one piece. KaTeX_Main comes with the KaTeX stylesheet; the rest is
// only a fallback for glyphs that font does not have.
const PAPER_FONT_STACK =
  "KaTeX_Main, 'Latin Modern Roman', 'Computer Modern Serif', 'Times New Roman', serif"

// In em, so the gap follows the font size.
const SPACING: Record<PaperSpacing, string> = {
  compact: '0.6em',
  normal: '1.2em',
  airy: '2em',
}

/** The CSS variables the sheet, the measuring copy and the blocks read. */
export function paperCssVars(layout: WorksheetLayout): Record<string, string> {
  return {
    '--page-w': `${PAGE_WIDTH_MM}mm`,
    '--page-h': `${PAGE_HEIGHT_MM}mm`,
    '--margin-x': `${MARGIN_X_MM}mm`,
    '--margin-y': `${MARGIN_Y_MM}mm`,
    '--paper-font': PAPER_FONT_STACK,
    '--paper-font-size': `${layout.fontSizePt}pt`,
    '--paper-gap': SPACING[layout.spacing],
    '--problem-columns': String(PROBLEM_COLUMNS),
  }
}

/** A problem with its place in the worksheet. */
export interface PaperProblemItem {
  key: string
  /** 1-based, the number printed before it. */
  number: number
  problem: ProblemEditorDraft
}

/**
 * One unbreakable piece of the sheet: the heading, one problem (alignment
 * vertical) or one row of problems side by side (alignment horizontal).
 */
export type PaperBlock =
  | { kind: 'heading'; key: string }
  | { kind: 'problem'; key: string; number: number; problem: ProblemEditorDraft }
  | { kind: 'row'; key: string; items: PaperProblemItem[] }
