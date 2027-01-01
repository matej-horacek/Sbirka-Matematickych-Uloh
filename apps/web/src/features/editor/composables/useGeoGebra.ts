import { ref } from 'vue'

// -----------------------------------------------------------------------------
// GeoGebra applet for the "insert graph" dialog.
//
// The applet is only a drawing tool: on confirm the construction is exported as
// a high-DPI PNG, which goes through the normal image upload and ends up in the
// Markdown as `img:<id>`. The XML is returned too, so it can be stored with the
// image and the graph re-opened for editing later.
// -----------------------------------------------------------------------------

const GEOGEBRA_SCRIPT = 'https://www.geogebra.org/apps/deployggb.js'

/** The part of the GeoGebra API this editor uses. */
interface GgbApi {
  getPNGBase64(
    exportScale: number,
    transparent: boolean,
    dpi: number,
    copyToClipboard?: boolean,
    greyscale?: boolean,
  ): string
  getXML(): string
  getObjectNumber(): number
  setSize?(width: number, height: number): void
  remove?(): void
}

interface GgbAppletInstance {
  inject(containerId: string): void
}

interface GgbAppletConstructor {
  new (params: Record<string, unknown>, html5NoWebSimple?: boolean): GgbAppletInstance
}

declare global {
  interface Window {
    GGBApplet?: GgbAppletConstructor
  }
}

let scriptPromise: Promise<void> | null = null

function loadGeoGebraScript(): Promise<void> {
  if (window.GGBApplet) return Promise.resolve()

  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = GEOGEBRA_SCRIPT
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      scriptPromise = null
      script.remove()
      reject(new Error('GeoGebru se nepodařilo načíst. Zkontrolujte připojení k internetu.'))
    }
    document.head.appendChild(script)
  })

  return scriptPromise
}

function base64ToFile(base64: string, filename: string, type: string): File {
  const raw = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64
  const binary = atob(raw)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

  return new File([bytes], filename, { type })
}

export interface GeoGebraExport {
  file: File
  xml: string
}

export function useGeoGebra() {
  const loading = ref(false)
  const ready = ref(false)
  const error = ref<string | null>(null)

  let api: GgbApi | null = null
  let size = { width: 800, height: 600 }
  // Guards against an applet that finishes loading after the dialog was closed.
  let generation = 0

  function resize(width: number, height: number) {
    size = { width: Math.floor(width), height: Math.floor(height) }
    api?.setSize?.(size.width, size.height)
  }

  async function mount(container: HTMLElement, width: number, height: number) {
    destroy()
    resize(width, height)

    const current = ++generation
    loading.value = true
    error.value = null

    try {
      await loadGeoGebraScript()
      if (current !== generation) return

      const GGBApplet = window.GGBApplet
      if (!GGBApplet) throw new Error('GeoGebru se nepodařilo načíst.')

      // The applet is injected by element id.
      const containerId = `ggb-${crypto.randomUUID()}`
      container.id = containerId

      const params = {
        appName: 'graphing',
        width: size.width,
        height: size.height,
        showToolBar: true,
        showAlgebraInput: true,
        showMenuBar: false,
        showResetIcon: false,
        enableShiftDragZoom: true,
        language: 'cs',
        appletOnLoad: (loaded: GgbApi) => {
          if (current !== generation) {
            loaded.remove?.()
            return
          }

          api = loaded
          // The window may have changed while the applet was loading.
          api.setSize?.(size.width, size.height)
          ready.value = true
          loading.value = false
        },
      }

      new GGBApplet(params, true).inject(containerId)
    } catch (caught) {
      if (current !== generation) return

      loading.value = false
      error.value =
        caught instanceof Error ? caught.message : 'GeoGebru se nepodařilo načíst.'
    }
  }

  /** PNG at 2x scale, transparent background, 300 DPI, plus the construction XML. */
  function exportPng(): GeoGebraExport | null {
    error.value = null

    if (!api || api.getObjectNumber() === 0) {
      error.value = 'Nejdřív do grafu něco nakreslete.'
      return null
    }

    const base64 = api.getPNGBase64(2, true, 300)

    return {
      file: base64ToFile(base64, 'graf.png', 'image/png'),
      xml: api.getXML(),
    }
  }

  function destroy() {
    generation++

    try {
      api?.remove?.()
    } catch {
      // The applet may already be gone together with its container.
    }

    api = null
    ready.value = false
    loading.value = false
  }

  return { loading, ready, error, mount, resize, exportPng, destroy }
}
