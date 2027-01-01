<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import type { Sqid } from '@/features/editor/types'

import { studentLinksApi, type StudentLink } from '../api/studentLinksApi'

const props = defineProps<{ worksheetId: Sqid; worksheetName: string }>()
const open = defineModel<boolean>('open', { required: true })

const router = useRouter()
const dialog = ref<HTMLDialogElement | null>(null)
const links = ref<StudentLink[]>([])
const isLimited = ref(false)
const days = ref(7)
const isBusy = ref(false)
const error = ref('')
const copiedId = ref<Sqid | null>(null)

const EXPIRY = [
  { days: 1, text: '1 den' },
  { days: 7, text: '7 dní' },
  { days: 30, text: '30 dní' },
]

async function run(action: () => Promise<void>, message: string) {
  isBusy.value = true
  error.value = ''
  try {
    await action()
  } catch {
    error.value = message
  } finally {
    isBusy.value = false
  }
}

const load = () =>
  run(async () => {
    links.value = (await studentLinksApi.list(props.worksheetId)).items
  }, 'Odkazy se nepodařilo načíst. Zavřete okno a zkuste to znovu.')

const create = () =>
  run(async () => {
    // null = the link never expires.
    const expiresAt = isLimited.value
      ? new Date(Date.now() + days.value * 86_400_000).toISOString()
      : null

    const link = await studentLinksApi.create({
      worksheetId: props.worksheetId,
      expiresAt,
      label: null,
    })
    links.value.unshift(link)
  }, 'Odkaz se nepodařilo vytvořit. Zkuste to znovu.')

function revoke(link: StudentLink) {
  if (!window.confirm('Zrušit odkaz? Žákům přestane fungovat a nejde obnovit.')) return

  void run(async () => {
    await studentLinksApi.revoke(link.id)
    links.value = links.value.filter((other) => other.id !== link.id)
  }, 'Odkaz se nepodařilo zrušit. Zkuste to znovu.')
}

function url(link: StudentLink): string {
  const { href } = router.resolve({ name: 'shared-worksheet', params: { code: link.code } })
  return new URL(href, window.location.origin).href
}

async function copy(link: StudentLink) {
  try {
    await navigator.clipboard.writeText(url(link))
    copiedId.value = link.id
  } catch {
    error.value = 'Kopírování se nezdařilo. Označte odkaz a zkopírujte ho ručně.'
  }
}

function validity(link: StudentLink): string {
  return link.expiresAt
    ? `Platí do ${new Date(link.expiresAt).toLocaleString('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' })}`
    : 'Platí bez omezení'
}

watch(
  [open, dialog],
  ([isOpen, element]) => {
    if (!element) return
    if (isOpen && !element.open) {
      links.value = []
      copiedId.value = null
      isLimited.value = false
      days.value = 7
      element.showModal()
      void load()
    } else if (!isOpen && element.open) {
      element.close()
    }
  },
  { immediate: true },
)
</script>

<template>
  <dialog ref="dialog" class="link-modal" aria-labelledby="link-modal-title" @close="open = false">
    <header class="link-modal__header">
      <h2 id="link-modal-title">Sdílet {{ worksheetName }}</h2>
      <button type="button" class="link-modal__close" aria-label="Zavřít" @click="open = false">✕</button>
    </header>

    <div class="link-modal__body">
      <label class="limit">
        <input v-model="isLimited" type="checkbox" />
        Omezit platnost odkazu
      </label>

      <fieldset v-if="isLimited" class="expiry" aria-label="Platnost odkazu">
        <label v-for="option in EXPIRY" :key="option.days" class="expiry__option">
          <input v-model="days" type="radio" name="expiry" :value="option.days" />
          <span>{{ option.text }}</span>
        </label>
      </fieldset>

      <button type="button" class="btn btn--primary" :disabled="isBusy" @click="create">
        Vytvořit odkaz
      </button>

      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <ul v-if="links.length" class="links">
        <li v-for="link in links" :key="link.id">
          <div class="link__box">
            <input
              :value="url(link)"
              readonly
              aria-label="Odkaz"
              @focus="($event.target as HTMLInputElement).select()"
            />
            <button type="button" class="btn" @click="copy(link)">
              {{ copiedId === link.id ? 'Zkopírováno' : 'Kopírovat' }}
            </button>
          </div>

          <div class="link__meta">
            <button type="button" class="link__remove" :disabled="isBusy" @click="revoke(link)">
              Odstranit
            </button>
            <span>{{ validity(link) }}</span>
          </div>
        </li>
      </ul>
    </div>
  </dialog>
</template>

<style scoped>
/* Class names must not repeat the parent's: its scoped styles also reach this root element. */
.link-modal {
  width: min(36rem, calc(100vw - 2rem));
  max-height: calc(100dvh - 2rem);
  padding: 0;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 0;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-pop);
}
.link-modal::backdrop { background: rgba(6, 48, 61, 0.35); }
.link-modal__header { position: relative; padding: 1.1rem 3.5rem 0.5rem; text-align: center; }
.link-modal__header h2 { margin: 0; font-size: 1.2rem; overflow-wrap: anywhere; }
.link-modal__close {
  position: absolute;
  top: 0.8rem;
  right: 1rem;
  width: 2rem;
  height: 2rem;
  font-size: 1.1rem;
  background: none;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
}
.link-modal__body { display: flex; flex-direction: column; gap: 1.25rem; padding: 0.75rem 1.5rem 1.5rem; }
.limit { display: flex; align-self: flex-start; align-items: center; gap: 0.6rem; font-weight: 700; cursor: pointer; }
.limit input { width: 1.15rem; height: 1.15rem; margin: 0; accent-color: var(--color-primary); }
.expiry { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 0.5rem; margin: 0; padding: 0; border: 0; }
.expiry__option { position: relative; cursor: pointer; }
.expiry__option input { position: absolute; opacity: 0; }
.expiry__option span {
  display: block;
  padding: 0.45rem 1rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
}
.expiry__option input:checked + span { background: var(--color-tint); border-color: var(--color-primary); font-weight: 700; }
.expiry__option input:focus-visible + span { outline: 3px solid var(--color-accent-ink); outline-offset: 2px; }
.btn {
  flex: none;
  padding: 0.5rem 1.2rem;
  font: inherit;
  font-weight: 700;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  cursor: pointer;
}
.btn--primary { align-self: center; color: var(--color-on-primary); background: var(--color-primary); border-color: var(--color-primary); }
.btn:disabled, .link__remove:disabled { opacity: 0.55; cursor: not-allowed; }
.error { margin: 0; color: #991b1b; font-weight: 600; text-align: center; }
.links {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin: 0;
  padding: 1.25rem 0 0;
  list-style: none;
  border-top: 1px solid var(--color-border);
}
.link__box {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.4rem 0.4rem 1rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 1rem;
}
.link__box input {
  flex: 1;
  min-width: 0;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
}
.link__meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  margin-top: 0.6rem;
  padding: 0 0.5rem;
  font-size: 0.85rem;
  color: var(--color-muted);
}
.link__remove {
  padding: 0.35rem 1rem;
  font: inherit;
  font-weight: 700;
  color: #991b1b;
  background: var(--color-surface);
  border: 1px solid #e9b4b4;
  border-radius: 999px;
  cursor: pointer;
}
.link__remove:hover:not(:disabled) { background: #fdf0f0; border-color: #991b1b; }
</style>