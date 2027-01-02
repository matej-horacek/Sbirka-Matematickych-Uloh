# Problem domain: how problems work

This file describes the problem model as it stands on 2027-01-01 (a short overview is in `Doc.md`): what each property means, which operation changes it, and which operations write to rows other than the one in the request.
Decisions and their reasons are in `DECISIONS-11-1.md`; this file describes the result. The API contract is `openapi.yaml` (5.0.0) and the database is `schema.prisma`.

Every rule carries a tag:

- **[code]**: the API does this today (mock and Prisma).
- **[spec]**: `openapi.yaml` promises it, but the API does not do it yet.
- **[schema]**: a column or table exists, but no code reads or writes it.
- **[decided]**: a decision in `DECISIONS-11-1.md` that the code does not follow yet.
- **[open]**: not decided yet.

---

## 1. One table, three shapes

Everything is a row in `problem`. A set is not a separate entity: it is a problem with children.

| Shape | How you recognise it | Rules |
|---|---|---|
| **Standalone** | no `problem_part` row as a child, no children | Normal problem. |
| **Set parent** | at least one `problem_part` row with `parent_id` = this problem | Must have no `result` (`SET_PARENT_HAS_RESULT`). Cannot be put into another set. [code] |
| **Set child** | exactly one `problem_part` row with `child_id` = this problem | Belongs to one set only (`child_id` is unique). Cannot have children of its own (one level only). Cannot be deleted, published, dissolved or turned into a set directly (`IS_SET_CHILD`, `SET_CHILD_NOT_PUBLISHABLE`). [code] |

- `childCount` in the API is counted on read and never stored. Soft-deleted children are not counted. [code]
- Set children never appear on their own in `listProblems`; only standalone problems and set parents do. [code]
- When the last child is removed, the parent is a standalone problem again, because no flag says "set". [code]
- `problem_part.position` holds the order of the children (section 7).

## 2. Properties of a problem

| Column | Meaning | API field (who sees it) | Changed by |
|---|---|---|---|
| `id` | integer key | `id` as a Sqid (everyone) | — |
| `name`, `assignment`, `solution`, `result`, `difficulty`, `language_id` | the content | same names (everyone who can see it); `solution` not in the API yet | PATCH, take-over [spec] |
| `author_id` | owner; the only person who can edit | `author` (everyone) | never (a copy gets the copier as its author) |
| `publish_status` | lifecycle (section 5) | `status` (author only) | publish, withdraw, admin actions; only on the public copy (section 5) |
| `lock_version` | concurrency token for editing (section 3) | `lockVersion` (author only, also on each child) | every applied edit of this row |
| `version` | content version that copy holders compare against (section 3) | `version` (author only) | section 3.2 |
| `minor_version` | small changes that should not notify copy holders | not in the API | section 3.3 |
| `original_problem_id` | the problem this one was copied from | `originalId` (author only) | copy |
| `original_problem_version` | the original's `version` at copy (or take-over) time | not exposed | copy; take-over [spec] |
| `dismissed_update_version` | the original's version the holder chose to ignore | not exposed | dismiss-update [spec] |
| `source_id` → `content_source` | origin type, citation, licence, display flags; 1:1, each copy gets its own row | `source` (everyone) | create, copy, publish (licence only), add to a published set (licence only) |
| `content_schema_version` | format version of the content | not exposed | nothing yet [schema] |
| `created_at`, `updated_at` | timestamps (`updated_at` via `@updatedAt`) | `createdAt`, `updatedAt` | any write to the row |
| `deleted_at` | soft delete; the row is invisible everywhere | — | delete, dissolve (the parent) |
| `problem_tag`, `problem_chapter` | tags and chapters, sorted by name with Czech collation | `tags`, `chapters` (personal ones only for their owner, D-69) | create, PATCH (replaces the whole list), copy, deleting a personal tag or chapter |

## 3. The three counters

Three numbers on one row, each answering a different question:

| Counter | Question it answers | Who uses it |
|---|---|---|
| `lock_version` | "Did someone save this row since I loaded it?" | the editor, to avoid overwriting another save |
| `version` | "Did the content change enough that copies should be offered the update?" | `updateAvailable` on copies |
| `minor_version` | "Did a small fix happen that copy holders don't need to see?" | nothing reads it yet |

### 3.1 `lock_version` (optimistic lock)

- Starts at 1. The client sends back the value it loaded. A mismatch is 409 `LOCK_MISMATCH`, or 412 where the value goes in `If-Match` (DELETE). [code]
- It is checked and raised in one UPDATE (`WHERE lock_version = ?`), so of two saves at the same time only one goes through. This covers editing a problem, its images and the parts of a set. [code, D-11]
- A set and its parts have **separate** locks: one person can edit a part while another reorders the set. [code]
- Publishing, and moving a problem in or out of a set, don't raise the problem's own lock. [code]

### 3.2 `version` (content version)

On your own (working) row, `version` goes up by 1 with: [code]

- every saved edit, also one of only tags or chapters;
- every change of its images;
- on a set: every saved edit of a part, and every part added, moved or removed (Q-004).

The public copy has its own `version`. It goes up only when a publish changes the content (section 5). A new copy starts at 1, and `original_problem_version` remembers what it was copied from. [code]

### 3.3 `minor_version`

- Used only on public copies: a publish that changes only tags or chapters raises it instead of `version`. Nothing reads it yet. [code, D-57]
- A trusted teacher marking an edit as minor is not built. [decided D-16]

## 4. Copies and updates

### 4.1 What a copy is

`POST /problems/{id}/copy`, or `copyFromId` when adding a child to a set. Anyone who can see the original can copy it (their own, published, or shared with them). [code]

| Copied | How |
|---|---|
| content (name, assignment, result, language, difficulty) | as is [code] |
| author | the caller [code] |
| status | always `PRIVATE` [code] |
| `version`, `lock_version` | 1, 1 [code] |
| `original_problem_id`, `original_problem_version` | the original's id and its current `version` [code] |
| source | OWN → `LICENSED_USE` with `"Převzato od: <displayName>"`; LICENSED_USE and FREE_USE keep their type and citation; **copying your own OWN problem stays OWN with no citation** (O-4). The licence is always inherited. [code] |
| tags, chapters | only the global ones, unless the caller owns the original (then all of them) [code] |
| attachments | the caller gets their own image rows that share the stored files; one they already have is reused. Deleted and blocked images are left out [code, D-68] |
| children | copying a **set** copies every child (recursively, keeping positions); each child copy links to its own original child. Copying a **child** gives a standalone problem; the original set is not changed. [code] |

The original is never written to by a copy.

### 4.2 `updateAvailable` [spec, not in code]

- Computed on read and never stored (O-2). Shown only to the copy's author, and on a set only on the set, never on its children.
- `true` when `original.version > copy.original_problem_version` **and** `original.version` ≠ `copy.dismissed_update_version`.
- Because a child edit raises the set's `version`, someone who copied a whole set sees the update when any child of the original changes. So do changes of the set's parts.
- Editing the copy itself never makes it `true`.
- `listProblems?scope=mine&updateAvailable=true` lists your copies with an update; with `limit=1`, `meta.total` is the badge count. Combined with `scope=public` → 400.
- `listProblems?ids=…` (batch read, max 100) is also spec-only.

### 4.3 Take over / dismiss [spec, not in code]

- **take-over-update** (needs the copy's `lockVersion`): replaces the copy's content with the original's current content and sets `original_problem_version` = original `version`. On a set, the children are replaced with fresh copies of the original's children. Tags, chapters and source stay unchanged. Any edits the holder made to the copy are overwritten. A set child → 409 `IS_SET_CHILD`; nothing new → 409 `NO_UPDATE_AVAILABLE`.
- **dismiss-update**: sets `dismissed_update_version` = original `version`. The notice comes back when the original's version goes up again. Nothing else changes.

## 5. Publishing

Your problem and its public version are two rows. [code, D-25, D-54]

| | Working row | Public copy |
|---|---|---|
| Who sees it | the author, and teachers it is shared with | every teacher |
| Status | always `PRIVATE` | `PUBLISHED`, `WITHDRAWN` or `BLOCKED` |
| Who changes it | the author, freely and at once | only publishing again, withdrawing, or an admin |

Editing never waits for review and never changes what is public. Only publishing does.

### 5.1 Publish

- Who: trusted teachers and admins publish at once (200). A verified teacher's publish waits for an admin (202). A registered teacher gets 403 `TRUST_TOO_LOW`. [code, D-64]
- The first publish makes the public copy; later ones update the same copy. Everything is checked first and written in one transaction. [code]
- A set is published with its parts, a problem with its attached images, a worksheet with its problems. A part can't be published alone (409 `SET_CHILD_NOT_PUBLISHABLE`). [code, D-56]
- Every problem needs a licence that allows publication. `licenseId` in the request fills in the missing ones; a licence is never changed once set. Otherwise 409 `LICENSE_REQUIRED`. [code]
- If anything in it was blocked by an admin → 403. [code]
- Every publish that changes a public problem stores a `problem_revision`. [code, D-37]

### 5.2 Review

- A waiting publish is a `publish_request`. If the author changes the content while it waits, it can't be approved (409 `REQUEST_OUTDATED`) and must be submitted again. Publishing again replaces the waiting request. [code, D-64]
- Admins see the content only while the request waits. Afterwards it is private again. [code]

### 5.3 Taking content down

- **Withdraw** (author): the public copy is `WITHDRAWN`. Never needs review; publishing again brings it back. [code, D-62]
- **Remove** (admin): `WITHDRAWN`, and also taken off public worksheets (an image: off public problems). The author may publish again. [code, D-65]
- **Block** (admin): `BLOCKED`. The author can't publish it until an admin unblocks it. [code, D-65]
- **Ban a user** (admin): everything of theirs is hidden from others until the ban ends. [code, D-66]
- Copies other teachers already made stay in all four cases.

### 5.4 Who can see and change a problem

- See: the author, everyone if it is `PUBLISHED`, and teachers it is shared with, also through its set or a worksheet that holds it (section 11). Admins also see withdrawn and blocked public copies, but not private work. [code]
- Change: only the author, and only the working row. Others get 404 on what they can't see and 403 on what they can. [code]
- Only the author sees `status`, `version`, `lockVersion` and `originalId`. [code]

## 6. Operations that write to more than one row

All of these work on working rows. "Set" = the parent of the row in the request. [code unless marked]

| Operation | Other rows written |
|---|---|
| **Edit a part** | set: `version +1` (not its lock) |
| **Add a part** (`problemId`) | the problem itself moves into the set, no copy; all parts renumbered; set: `lock_version +1`, `version +1` |
| **Add a part** (`copyFromId`) | a new copy, then the same; the original is not touched |
| **Reorder parts** | all parts renumbered; set: `lock_version +1`, `version +1` |
| **Remove a part** | it becomes a standalone problem; set: `lock_version +1`, `version +1` |
| **Dissolve a set** | the parent is soft-deleted, every part becomes a standalone problem |
| **Delete a set** | every part is soft-deleted too; its public copy and the copy's parts → `WITHDRAWN` |
| **Copy a set** | a new parent and a new row per part |
| **Take over an update** [spec] | the old parts are replaced by fresh copies of the original's parts |

A copy never changes its original, and an original never changes its copies.

## 7. Order of children

- `problem_part.position` is a string key `a0000`, `a0001`, … (base 36), unique per set. [code]
- Every structure change **renumbers all children** in the same transaction as the lock check (two passes through `~<id>` placeholders to avoid the unique constraint). Removing a part leaves a gap, which is harmless. [code]
- `afterId`: missing = at the end (add only), `null` = first, a child id = right after it. [code; DOMAIN-REVIEW]
- Later: real fractional indexing, i.e. insert between neighbours without renumbering. [Phase B TODO]

## 8. Deletion

- Soft delete only (`deleted_at`). Deleted rows are filtered out of every read. [code]
- A set child cannot be deleted directly (`IS_SET_CHILD`): remove it from the set first. [code]
- Deleting a problem that has a public copy needs no review: the public copy becomes `WITHDRAWN`. [code, D-46]
- Copies of a deleted problem keep `original_problem_id` in the DB for audit, and the copy stands alone: no update offers, and the holder sees a flag (computed on read) that the original is no longer available. The citation stays. [decided D-36, which changes D-24]
- Pulling or deleting never removes the public copy: it gets the status `WITHDRAWN` and keeps its link to the working row, its version and its revisions, so copies keep their `original_problem_id` and see updates again after a re-publication. [decided D-46]

## 9. Worksheets

A worksheet is the author's ordered list of problems to print or hand out. Only the author edits it. It is private until it is published or shared.

| Topic | Rule |
|---|---|
| Items | Standalone problems and sets, each at most once. A part of a set can't be added alone (409 `IS_SET_CHILD`). [code] |
| Adding your own problem | A live reference: later edits show up in every worksheet that uses it. [code, D-32, D-41] |
| Adding someone else's problem | It is copied into your library first, and the copy goes in. [code, D-27] |
| Removing | Only unlinks; the problem stays in your library. [code, D-42] |
| Counters | `lock_version` and `version` go up with every item change. Editing raises `version` only when the name, difficulty or language changes. [code, D-43] |
| Publishing | Makes a public copy, as in section 5, and publishes your problems in it. Withdrawing the worksheet leaves those problems published. [code, D-56, D-62] |
| Copying | A new private worksheet. Your own working problems are reused, all others are copied. Deleted problems and those hidden by an admin are left out. [code] |
| Deleted problems | Skipped on read; the link goes away with the next item change. [code, D-45] |

## 10. Images (assets)

- An `asset` is a row in the uploader's library that points to a stored file. PNG, JPEG, WebP or GIF; hidden data such as the GPS location is removed on upload. [code, D-52]
- An `attachment` row says that a problem uses an image. One attached by the teacher (`BELOW`) is shown below the problem, in the chosen order. Only images from your own library can be attached. [code, D-71]
- Publishing a problem publishes its attached images. Copies and public copies share the same stored file, so a file may only be deleted when no asset uses it. [code, D-58]
- An image can also be in the text: `![...](img:<id>)`. Every save checks that it is from your library and links it with the placement `INLINE`, so it is published, copied and shown to students like an attached one. Copies get their own ids in the text. [code, D-68]
- Whoever can see a problem can see its images. Students don't get the ones that are only in the result. [code, D-70]
- Not built: images on worksheets, cleaning up unused files.

## 11. Sharing

- **Teacher share**: named teachers can see a private problem, worksheet or image, and copy it. They can't edit it. [code]
- **Student link**: anyone with the code opens a worksheet without an account and without results. It can expire or be revoked (410). [code]
- Both show the working row as it is now, not the public copy. [code]
- **Both open everything the item shows right now**: worksheet → its problems and sets → set parts → their images. Never upwards: a shared part doesn't open its set. Taking a problem out of a shared worksheet ends the access it gave. [code, D-70]
