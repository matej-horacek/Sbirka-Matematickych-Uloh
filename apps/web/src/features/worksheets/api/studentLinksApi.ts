import { http } from '../../../../shared/api/http'
import type {
  ChapterRef,
  ProblemContentDraft,
  ProblemEditorDraft,
  Sqid,
  TagRef,
  UserRef,
} from '@/features/editor/types'

export interface StudentLink {
  id: Sqid
  code: string
  worksheetId: Sqid
  label: string | null
  expiresAt: string | null
  createdAt: string
  status: string
}

interface SharedPart {
  id: Sqid
  name: string
  assignment: string
}

export interface SharedLink {
  code: string
  expiresAt: string | null
  worksheet: {
    name: string
    difficulty: number | null
    author: UserRef
    /** Not in SharedWorksheet yet: the backend has to add these two. */
    chapters?: ChapterRef[]
    tags?: TagRef[]
    items: (SharedPart & { difficulty: number | null; children: SharedPart[] })[]
  }
}

export const studentLinksApi = {
  /** Active links of one worksheet, newest first. */
  list(worksheetId: Sqid): Promise<{ items: StudentLink[] }> {
    const query = new URLSearchParams({ worksheetId, limit: '50' })
    return http<{ items: StudentLink[] }>(`/student-links?${query}`)
  },

  create(body: { worksheetId: Sqid; expiresAt: string | null; label: string | null }) {
    return http<StudentLink>('/student-links', { method: 'POST', body })
  },

  revoke(id: Sqid): Promise<void> {
    return http<void>(`/student-links/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  /** No login needed. */
  open(code: string): Promise<SharedLink> {
    return http<SharedLink>(`/shared/${encodeURIComponent(code)}`)
  },
}

function toContent(part: SharedPart, difficulty: number | null = null): ProblemContentDraft {
  return {
    id: part.id,
    lockVersion: null,
    name: part.name,
    markdown: part.assignment,
    solution: null,
    difficulty,
    language: null,
    chapters: [],
    tags: [],
  }
}

/** The shape WorksheetPaper draws. */
export function toPaperProblems(link: SharedLink): ProblemEditorDraft[] {
  return link.worksheet.items.map((item) => ({
    ...toContent(item, item.difficulty),
    subproblems: item.children.map((child) => ({ key: child.id, ...toContent(child) })),
  }))
}