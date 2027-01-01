import { createApp, type Component } from 'vue'

import '../styles/print.css'

// Prints one Vue component with the browser's own print dialog.
//
// The component is mounted into a separate off-screen container, so what gets
// printed does not depend on the screen size or on what is visible on the page.
// print.css then hides everything except that container.
//
// The component gets only its props: no router, Pinia or global components.

const HOST_CLASS = 'print-root'
/** A broken or very slow image must not block printing forever. */
const IMAGE_TIMEOUT_MS = 8000

let isPreparing = false
let removePrevious: (() => void) | null = null

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

function imageSettled(image: HTMLImageElement): Promise<void> {
  image.loading = 'eager' // a lazy image off screen would never load
  if (image.complete) return Promise.resolve()

  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, IMAGE_TIMEOUT_MS)
    image.addEventListener('load', done, { once: true })
    image.addEventListener('error', done, { once: true })
  })
}

/** Waits for images, fonts and the re-layout they cause. */
async function settle(host: HTMLElement) {
  await nextFrame()
  await Promise.all(Array.from(host.querySelectorAll('img'), imageSettled))
  await document.fonts.ready
  await nextFrame()
  await nextFrame()
}

/**
 * @param title Used as the suggested file name for "Save as PDF".
 */
export async function printComponent(
  component: Component,
  props: Record<string, unknown>,
  title?: string,
): Promise<void> {
  if (isPreparing) return
  isPreparing = true
  removePrevious?.()

  const host = document.createElement('div')
  host.className = HOST_CLASS
  host.setAttribute('aria-hidden', 'true')
  document.body.append(host)

  const app = createApp(component, props)
  const previousTitle = document.title

  // Removed on the user's next action, not on `afterprint`: some mobile
  // browsers fire that before the print preview has been drawn.
  const events = ['pointerdown', 'keydown', 'popstate'] as const
  const remove = () => {
    events.forEach((name) => window.removeEventListener(name, remove, true))
    app.unmount()
    host.remove()
    document.title = previousTitle
    removePrevious = null
  }

  try {
    app.mount(host)

    // Twice: the first pass can move content to other pages, which draws new images.
    await settle(host)
    await settle(host)

    if (title?.trim()) document.title = title.trim()
    removePrevious = remove
    events.forEach((name) => window.addEventListener(name, remove, true))

    window.print()
  } catch (error) {
    remove()
    throw error
  } finally {
    isPreparing = false
  }
}
