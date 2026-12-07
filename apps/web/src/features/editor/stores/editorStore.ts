import { defineStore } from 'pinia'
import { cloneDraft } from '../lib/cloneDraft'
import { createEmptySubproblemDraft } from '../lib/createEmptyProblemDraft'
import { subproblemLabel } from '../lib/subproblemLabel'
import { hasPendingUpload } from '../lib/imageTag'
import type { ChapterRef, ProblemDraft, TagRef } from '../types'

function validateMarkdown(markdown: string, prefix = ''): string[] {
  const errors: string[] = []

  if (!markdown.trim()) {
    errors.push(`${prefix}Zadání nesmí být prázdné.`)
  }

  // `img:temp_<uuid>` is the placeholder of an image that is still uploading.
  if (hasPendingUpload(markdown)) {
    errors.push(`${prefix}Počkejte, až se dokončí nahrávání obrázků.`)
  }

  return errors
}

export const useEditorStore = defineStore('editor', {
  state: () => ({
    problem: null as ProblemDraft | null,
    isSaved: true,
  }),

  getters: {
    errors(state): string[] {
      const draft = state.problem
      if (!draft) return []

      const errors = validateMarkdown(draft.markdown)

      draft.subproblems.forEach((sub, index) => {
        errors.push(
          ...validateMarkdown(sub.markdown, `Podúloha ${subproblemLabel(index)}: `),
        )
      })

      // The same message can appear for several texts.
      return [...new Set(errors)]
    },
  },

  actions: {
    loadProblem(problem: ProblemDraft) {
      this.problem = cloneDraft(problem)
      this.isSaved = true
    },

    setMarkdown(markdown: string) {
      if (!this.problem) return

      this.problem.markdown = markdown
      this.isSaved = false
    },

    /**
     * Tags and chapters belong to the main problem. Subproblems inherit them,
     * so their copies are kept equal here (and enforced again on save).
     */
    setTags(tags: TagRef[]) {
      if (!this.problem) return

      // Plain copies: the list comes from props and may hold reactive proxies.
      const plain = cloneDraft(tags)
      this.problem.tags = plain

      for (const sub of this.problem.subproblems) {
        sub.tags = cloneDraft(plain)
      }

      this.isSaved = false
    },

    setChapters(chapters: ChapterRef[]) {
      if (!this.problem) return

      const plain = cloneDraft(chapters)
      this.problem.chapters = plain

      for (const sub of this.problem.subproblems) {
        sub.chapters = cloneDraft(plain)
      }

      this.isSaved = false
    },

    addSubproblem() {
      if (!this.problem) return

      const sub = createEmptySubproblemDraft()
      sub.tags = this.problem.tags.map((tag) => ({ ...tag }))
      sub.chapters = this.problem.chapters.map((chapter) => ({ ...chapter }))

      this.problem.subproblems.push(sub)
      this.isSaved = false
    },

    setSubproblemMarkdown(key: string, markdown: string) {
      const sub = this.problem?.subproblems.find((item) => item.key === key)
      if (!sub) return

      sub.markdown = markdown
      this.isSaved = false
    },

    removeSubproblem(key: string) {
      if (!this.problem) return

      this.problem.subproblems = this.problem.subproblems.filter(
        (sub) => sub.key !== key,
      )
      this.isSaved = false
    },

    moveSubproblem(key: string, direction: -1 | 1) {
      if (!this.problem) return

      const subs = this.problem.subproblems
      const index = subs.findIndex((sub) => sub.key === key)
      const target = index + direction

      if (index === -1 || target < 0 || target >= subs.length) return

      const [sub] = subs.splice(index, 1)
      if (sub) subs.splice(target, 0, sub)

      this.isSaved = false
    },

    /**
     * After a save that failed half way: take over the ids and lockVersions
     * that the backend already handed out (see saveProblemSet), so that the
     * next attempt continues instead of creating everything again.
     */
    applySavedIds(saved: ProblemDraft) {
      if (!this.problem) return

      this.problem.id = saved.id
      this.problem.lockVersion = saved.lockVersion

      for (const savedSub of saved.subproblems) {
        const sub = this.problem.subproblems.find((item) => item.key === savedSub.key)
        if (!sub) continue

        sub.id = savedSub.id
        sub.lockVersion = savedSub.lockVersion
      }
    },

    markSaved() {
      this.isSaved = true
    },
  },
})
