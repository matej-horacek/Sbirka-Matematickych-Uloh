import type { RouteRecordRaw } from 'vue-router'

// The static "editor" segment never collides with a future /worksheets/:id page.
export const worksheetRoutes: RouteRecordRaw[] = [
  {
    // The list of the user's worksheets.
    path: '/worksheets',
    name: 'worksheets',
    component: () => import('./pages/WorksheetsPage.vue'),
  },
  {
    // No id = a new worksheet, with id = edit that worksheet.
    path: '/worksheets/editor/:id?',
    name: 'worksheet-editor',
    component: () => import('./pages/WorksheetEditorPage.vue'),
    props: true,
    // The editor has its own header, which takes the place of the site navbar.
    meta: { hideNavbar: true },
  },
  {
    // The student view of a shared worksheet, no login.
    path: '/s/:code',
    name: 'shared-worksheet',
    component: () => import('./pages/SharedWorksheetPage.vue'),
    props: true,
    meta: { anyone: true, hideNavbar: true },
  },
]