import { renderMarkdown, type MarkdownEnv } from '../../../../shared/lib/markdownRenderer'
import type { WorksheetProblem } from '../types'

// Whole worksheet -> markdown. The `img:<id>` image pointers stay as they are:
// they are resolved by the shared renderer (see below).
export function worksheetToMarkdown(
  problems: WorksheetProblem[],
  title = 'Pracovní list',
): string {
  const body = problems
    .map((problem, index) => `## Úloha ${index + 1}\n\n${problem.markdown.trim()}`)
    .join('\n\n---\n\n')

  return `# ${title}\n\n${body}\n`
}

/**
 * Whole worksheet -> HTML for the A4 page, rendered by the SAME markdown-it +
 * KaTeX renderer as the editor and the problem cards. Images keep their width
 * and alignment (`![Alt|60%|center](img:<id>)`), so they follow the column
 * width of single- and multi-column layouts.
 */
export function worksheetToHtml(
  problems: WorksheetProblem[],
  title = 'Pracovní list',
  env: MarkdownEnv = {},
): string {
  const sections = problems
    .map(
      (problem, index) =>
        `<section class="worksheet-problem">` +
        `<h2>Úloha ${index + 1}</h2>` +
        renderMarkdown(problem.markdown, env) +
        `</section>`,
    )
    .join('\n')

  return `<h1>${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</h1>\n${sections}`
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()

  URL.revokeObjectURL(url)
}

export function useWorksheetMarkdown() {
  // TEMPORARY: downloads a .md file. Later, replace the body of this
  // function with a call to worksheetsApi (backend / database).
  function exportWorksheet(
    problems: WorksheetProblem[],
    worksheetId: string | number,
  ) {
    const markdown = worksheetToMarkdown(problems)
    downloadTextFile(`pracovni-list-${worksheetId}.md`, markdown)
  }

  /** The worksheet as HTML for the A4 preview / print layout. */
  function renderWorksheet(problems: WorksheetProblem[], title?: string): string {
    return worksheetToHtml(problems, title)
  }

  return { exportWorksheet, renderWorksheet }
}
