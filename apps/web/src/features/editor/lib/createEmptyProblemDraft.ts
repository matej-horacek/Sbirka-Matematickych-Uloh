import type { ProblemEditorDraft, SubproblemDraft } from '../types'

export function createEmptyProblemDraft(): ProblemEditorDraft {
  return {
    id: null,
    lockVersion: null,

    name: '',

    markdown: '',
    solution: null,

    difficulty: null,
    language: 'cs',

    chapters: [],
    tags: [],

    subproblems: [],
  }
}

/**
 * A new subproblem starts with an empty Markdown canvas. Tags and chapters are
 * always taken from the main problem (see saveProblemSet); language and
 * difficulty are copied from it when the subproblem is created.
 */
export function createEmptySubproblemDraft(): SubproblemDraft {
  return {
    key: crypto.randomUUID(),
    id: null,
    lockVersion: null,
    name: '',
    markdown: '',
    solution: null,
    difficulty: null,
    language: null,
    chapters: [],
    tags: [],
  }
}
