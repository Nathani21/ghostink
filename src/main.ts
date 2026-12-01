import './style.css'
import { checkOpenForm, checkSealForm, passwordHint } from './lib/forms'
import { seal, unseal } from './lib/seal'
import type { Result } from './lib/classic'
import { SHARE_PREFIX, makeShareLink, readSharedPackage } from './lib/share'
import { drawingSize, pngBytes, svgPath } from './lib/qr-image'
import type { QrGrid } from './lib/qr-image'

/** Find an element by id, or fail loudly if the page and the code disagree. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id)
  if (!(element instanceof type)) {
    throw new Error(`Missing #${id}`)
  }
  return element
}

// ---------- Tabs: Seal and Open, each with its own link (#seal, #open, #open=<sealed>) ----------

type Mode = 'seal' | 'open'
const MODES: readonly Mode[] = ['seal', 'open']

const tabs: Record<Mode, HTMLButtonElement> = {
  seal: byId('tab-seal', HTMLButtonElement),
  open: byId('tab-open', HTMLButtonElement),
}
const panels: Record<Mode, HTMLElement> = {
  seal: byId('panel-seal', HTMLElement),
  open: byId('panel-open', HTMLElement),
}

function modeFromHash(): Mode {
  return location.hash === '#open' || location.hash.startsWith(SHARE_PREFIX) ? 'open' : 'seal'
}

function showMode(mode: Mode): void {
  for (const each of MODES) {
    const selected = each === mode
    tabs[each].setAttribute('aria-selected', String(selected))
    tabs[each].tabIndex = selected ? 0 : -1
    panels[each].hidden = !selected
  }
}

for (const mode of MODES) {
  tabs[mode].addEventListener('click', () => {
    if (modeFromHash() !== mode) {
      location.hash = mode
    }
  })
  tabs[mode].addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const other: Mode = mode === 'seal' ? 'open' : 'seal'
      location.hash = other
      tabs[other].focus()
      event.preventDefault()
    }
  })
}
window.addEventListener('hashchange', () => {
  showMode(modeFromHash())
  loadSharedLink()
})
showMode(modeFromHash())

// ---------- Shared helpers ----------

/** Show or hide the password text for one or more fields. */
function wireShowButton(button: HTMLButtonElement, inputs: HTMLInputElement[]): void {
  button.addEventListener('click', () => {
    const show = button.getAttribute('aria-pressed') !== 'true'
    button.setAttribute('aria-pressed', String(show))
    button.textContent = show ? 'Hide' : 'Show'
    for (const input of inputs) {
      input.type = show ? 'text' : 'password'
    }
  })
}

/** Run the "ink develops" reveal again, even if it ran before. */
function reveal(element: HTMLElement): void {
  element.classList.remove('developing')
  void element.offsetWidth // restart the CSS animation
  element.classList.add('developing')
}

/** A Copy button. `getText` may fail (say, a message too long for a link): its error is shown instead. */
function wireCopyButton(
  button: HTMLButtonElement,
  status: HTMLElement,
  getText: () => Result<string>,
  failMessage: (text: string) => string = () => "Couldn't copy. Select the text and copy it yourself.",
): void {
  const label = button.textContent ?? 'Copy'
  let resetTimer: number | undefined
  button.addEventListener('click', async () => {
    window.clearTimeout(resetTimer)
    const made = getText()
    if (!made.ok) {
      status.textContent = made.error
      return
    }
    const text = made.value
    try {
      await navigator.clipboard.writeText(text)
      button.textContent = 'Copied'
      status.textContent = ''
    } catch {
      status.textContent = failMessage(text)
    }
    resetTimer = window.setTimeout(() => {
      button.textContent = label
    }, 2000)
  })
}

function setBusy(button: HTMLButtonElement, busy: boolean, idleLabel: string, busyLabel: string): void {
  button.disabled = busy
  button.textContent = busy ? busyLabel : idleLabel
}

// ---------- Seal ----------

const sealForm = byId('seal-form', HTMLFormElement)
const sealMessage = byId('seal-message', HTMLTextAreaElement)
const sealPassword = byId('seal-password', HTMLInputElement)
const sealConfirm = byId('seal-confirm', HTMLInputElement)
const sealHint = byId('seal-hint', HTMLParagraphElement)
const sealError = byId('seal-error', HTMLParagraphElement)
const sealSubmit = byId('seal-submit', HTMLButtonElement)
const sealResult = byId('seal-result', HTMLElement)
const sealOutput = byId('seal-output', HTMLTextAreaElement)

wireShowButton(byId('seal-show', HTMLButtonElement), [sealPassword, sealConfirm])
const sealCopyStatus = byId('seal-copy-status', HTMLParagraphElement)
wireCopyButton(byId('seal-copy', HTMLButtonElement), sealCopyStatus, () => ({ ok: true, value: sealOutput.value }))
wireCopyButton(
  byId('seal-copy-link', HTMLButtonElement),
  sealCopyStatus,
  () => makeShareLink(location.origin, sealOutput.value),
  (link) => `Couldn't copy. Select this link and copy it yourself: ${link}`,
)

sealPassword.addEventListener('input', () => {
  const hint = passwordHint(sealPassword.value)
  sealHint.textContent = hint ?? ''
  sealHint.hidden = hint === null
})

// Each edit makes a new revision. A seal that finishes after an edit belongs to
// the old inputs (say, the old password), so its result is thrown away.
let sealRevision = 0

sealForm.addEventListener('input', () => {
  sealRevision++
  hideQr()
  sealResult.hidden = true
  sealError.textContent = ''
})

sealForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  sealError.textContent = ''
  const checked = checkSealForm({
    message: sealMessage.value,
    password: sealPassword.value,
    confirm: sealConfirm.value,
  })
  if (!checked.ok) {
    sealError.textContent = checked.error
    return
  }
  const revision = sealRevision
  setBusy(sealSubmit, true, 'Seal message', 'Sealing…')
  try {
    const sealed = await seal(checked.value.message, checked.value.password)
    if (revision !== sealRevision) {
      return // the form changed while sealing
    }
    if (!sealed.ok) {
      sealError.textContent = sealed.error
      return
    }
    hideQr()
    sealOutput.value = sealed.value
    sealResult.hidden = false
    reveal(sealOutput)
  } finally {
    setBusy(sealSubmit, false, 'Seal message', 'Sealing…')
  }
})

// ---------- QR code of the share link (the QR library loads on first use) ----------

const SVG_NS = 'http://www.w3.org/2000/svg'
const QR_PIXELS_PER_MODULE = 8
const qrToggle = byId('seal-qr-toggle', HTMLButtonElement)
const qrPanel = byId('seal-qr-panel', HTMLDivElement)
const qrImage = byId('seal-qr', HTMLDivElement)
const qrError = byId('seal-qr-error', HTMLParagraphElement)
let qrGrid: QrGrid | null = null
// Bumped by hideQr, which runs whenever the sealed message changes (edit or new seal).
// A QR that finishes loading after a bump belongs to an old message and is dropped.
let qrRequest = 0

/** An SVG of the grid, drawn with DOM methods (no innerHTML, no data: images). */
function qrSvg(grid: QrGrid): SVGSVGElement {
  const n = String(drawingSize(grid))
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`)
  svg.setAttribute('shape-rendering', 'crispEdges')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', 'QR code of the share link')
  const background = document.createElementNS(SVG_NS, 'rect')
  background.setAttribute('width', n)
  background.setAttribute('height', n)
  background.setAttribute('fill', '#ffffff')
  const modules = document.createElementNS(SVG_NS, 'path')
  modules.setAttribute('d', svgPath(grid))
  modules.setAttribute('fill', '#17132b')
  svg.append(background, modules)
  return svg
}

/** Close the QR panel and forget its code (called whenever the sealed message changes). */
function hideQr(): void {
  qrRequest++
  qrPanel.hidden = true
  qrError.hidden = true
  qrError.textContent = ''
  qrImage.replaceChildren()
  qrGrid = null
  qrToggle.setAttribute('aria-expanded', 'false')
  qrToggle.textContent = 'QR code'
}

async function showQr(): Promise<void> {
  const request = qrRequest
  qrError.hidden = true // each attempt shows only its own error
  qrError.textContent = ''
  qrToggle.disabled = true
  try {
    const link = makeShareLink(location.origin, sealOutput.value)
    if (!link.ok) {
      qrError.textContent = link.error
      qrError.hidden = false
      return
    }
    const { makeQrGrid } = await import('./lib/qr')
    if (request !== qrRequest || sealResult.hidden) {
      return // the sealed message changed while the QR maker was loading
    }
    const made = makeQrGrid(link.value)
    if (!made.ok) {
      qrError.textContent = made.error
      qrError.hidden = false
      return
    }
    qrGrid = made.value
    qrImage.replaceChildren(qrSvg(made.value))
    qrPanel.hidden = false
    qrToggle.setAttribute('aria-expanded', 'true')
    qrToggle.textContent = 'Hide QR code'
  } catch {
    // Browsers remember a failed import() for the life of the page, so only a reload retries it
    qrError.textContent = "Couldn't load the QR maker. Check your connection, then reload the page."
    qrError.hidden = false
  } finally {
    qrToggle.disabled = false
  }
}

qrToggle.addEventListener('click', () => {
  if (qrPanel.hidden) {
    void showQr()
  } else {
    hideQr()
  }
})

byId('seal-qr-download', HTMLButtonElement).addEventListener('click', () => {
  if (qrGrid === null) {
    return
  }
  const png = pngBytes(qrGrid, QR_PIXELS_PER_MODULE)
  const url = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'ghostink-qr.png'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
})

// ---------- Open ----------

const openForm = byId('open-form', HTMLFormElement)
const openSealed = byId('open-sealed', HTMLTextAreaElement)
const openPassword = byId('open-password', HTMLInputElement)
const openError = byId('open-error', HTMLParagraphElement)
const openSubmit = byId('open-submit', HTMLButtonElement)
const openResult = byId('open-result', HTMLElement)
const openOutput = byId('open-output', HTMLDivElement)

wireShowButton(byId('open-show', HTMLButtonElement), [openPassword])
wireCopyButton(byId('open-copy', HTMLButtonElement), byId('open-copy-status', HTMLParagraphElement), () => ({
  ok: true,
  value: openOutput.textContent ?? '',
}))

// Same idea as sealRevision: an open that finishes after an edit is thrown away
let openRevision = 0

openForm.addEventListener('input', () => {
  openRevision++
  openResult.hidden = true
  openOutput.textContent = ''
  openError.textContent = ''
})

openForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  openError.textContent = ''
  const checked = checkOpenForm({ sealed: openSealed.value, password: openPassword.value })
  if (!checked.ok) {
    openError.textContent = checked.error
    return
  }
  const revision = openRevision
  setBusy(openSubmit, true, 'Open message', 'Opening…')
  try {
    const opened = await unseal(checked.value.sealed, checked.value.password)
    if (revision !== openRevision) {
      return // the form changed while opening
    }
    if (!opened.ok) {
      openError.textContent = opened.error
      return
    }
    openOutput.textContent = opened.value // textContent: the message is never treated as HTML
    openResult.hidden = false
    reveal(openOutput)
  } finally {
    setBusy(openSubmit, false, 'Open message', 'Opening…')
  }
})

// ---------- Share links: #open=<sealed> fills in the Open tab ----------

/**
 * If the page was opened from a share link, put its sealed message in the Open form,
 * then tidy the address bar back to #open so the long link isn't left on show.
 */
function loadSharedLink(): void {
  const shared = readSharedPackage(location.hash)
  if (shared === null) {
    return
  }
  history.replaceState(null, '', '#open')
  openRevision++ // an open still running belongs to whatever was there before
  openResult.hidden = true
  openOutput.textContent = ''
  if (!shared.ok) {
    openSealed.value = ''
    openError.textContent = shared.error
    return
  }
  openSealed.value = shared.value
  openError.textContent = ''
  openPassword.focus()
}

loadSharedLink()
