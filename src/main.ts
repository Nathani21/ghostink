import './style.css'
import { checkOpenForm, checkSealForm, passwordHint } from './lib/forms'
import { seal, unseal } from './lib/seal'
import { isClassicAlgorithm } from './lib/classic'
import type { Result } from './lib/classic'
import { SHARE_PREFIX, makeShareLink, readSharedPackage } from './lib/share'
import { drawingSize, pngBytes, svgPath } from './lib/qr-image'
import type { QrGrid } from './lib/qr-image'
import { NOT_PNG, decodePng, encodePng } from './lib/png'
import type { RgbImage } from './lib/png'
import { fileSize, fitWithin, rgbaToRgb } from './lib/photo'
import { hideSealed, revealSealed } from './lib/stego'
import { checkGhostLink, makeGhostImage } from './lib/ghost'
import { hideInText, revealFromText } from './lib/invisible'
import { MIN_CRACK_LETTERS, crackCaesar, letterCounts, runCipher } from './lib/lab'
import { THEME_COLORS, THEME_KEY, parseTheme } from './lib/theme'
import type { Theme } from './lib/theme'
import type { Direction } from './lib/lab'

/** Find an element by id, or fail loudly if the page and the code disagree. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id)
  if (!(element instanceof type)) {
    throw new Error(`Missing #${id}`)
  }
  return element
}

// ---------- Tabs: Seal and Open, each with its own link (#seal, #open, #open=<sealed>) ----------

type Mode = 'seal' | 'open' | 'lab'
const MODES: readonly Mode[] = ['seal', 'open', 'lab']

const tabs: Record<Mode, HTMLButtonElement> = {
  seal: byId('tab-seal', HTMLButtonElement),
  open: byId('tab-open', HTMLButtonElement),
  lab: byId('tab-lab', HTMLButtonElement),
}
const panels: Record<Mode, HTMLElement> = {
  seal: byId('panel-seal', HTMLElement),
  open: byId('panel-open', HTMLElement),
  lab: byId('panel-lab', HTMLElement),
}

function modeFromHash(): Mode {
  if (location.hash === '#lab') {
    return 'lab'
  }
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
      const step = event.key === 'ArrowRight' ? 1 : MODES.length - 1
      const other = MODES[(MODES.indexOf(mode) + step) % MODES.length]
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
  hidePhoto()
  hideGhost()
  hideText()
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
    hidePhoto()
    hideGhost()
    hideText()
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

// ---------- Hide the sealed message in a photo ----------

const photoPick = byId('seal-photo-pick', HTMLButtonElement)
const photoInput = byId('seal-photo-input', HTMLInputElement)
const photoPanel = byId('seal-photo-panel', HTMLDivElement)
const photoPreview = byId('seal-photo-preview', HTMLImageElement)
const photoNote = byId('seal-photo-note', HTMLParagraphElement)
const photoError = byId('seal-photo-error', HTMLParagraphElement)
let photoUrl: string | null = null
// Bumped whenever the sealed message changes or a new photo is picked; older work is dropped
let photoRequest = 0

/** Close the photo panel and let go of the last photo (called whenever the sealed message changes). */
function hidePhoto(): void {
  photoRequest++
  photoPanel.hidden = true
  photoError.hidden = true
  photoError.textContent = ''
  photoPreview.removeAttribute('src')
  if (photoUrl !== null) {
    URL.revokeObjectURL(photoUrl)
    photoUrl = null
  }
}

function showPhotoError(message: string): void {
  photoError.textContent = message
  photoError.hidden = false
}

/**
 * Read a picked image as pixels, scaled to fit MAX_PHOTO_SIDE. Canvas is fine here:
 * this is the cover photo, and noise some browsers add to canvas reads is harmless.
 * Transparent areas become white.
 */
async function readCover(file: File): Promise<{ image: RgbImage; original: { width: number; height: number } } | null> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return null
  }
  const original = { width: bitmap.width, height: bitmap.height }
  const { width, height } = fitWithin(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (context === null) {
    bitmap.close()
    return null
  }
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return { image: rgbaToRgb(width, height, context.getImageData(0, 0, width, height).data), original }
}

async function makePhoto(file: File): Promise<void> {
  hidePhoto()
  const request = photoRequest
  photoPick.disabled = true
  photoPick.textContent = 'Hiding…'
  try {
    const cover = await readCover(file)
    if (request !== photoRequest) {
      return
    }
    if (cover === null) {
      showPhotoError("ghostink can't open this image. Try a JPEG or PNG photo.")
      return
    }
    const hidden = hideSealed(cover.image, sealOutput.value)
    if (!hidden.ok) {
      showPhotoError(hidden.error)
      return
    }
    const png = await encodePng(hidden.value)
    if (request !== photoRequest) {
      return // the sealed message changed while the photo was being made
    }
    photoUrl = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
    photoPreview.src = photoUrl
    const { width, height } = hidden.value
    const scaled = width !== cover.original.width || height !== cover.original.height
    photoNote.textContent =
      `Hidden in a ${width} × ${height} PNG (${fileSize(png.length)}).` +
      (scaled ? ` Scaled down from ${cover.original.width} × ${cover.original.height} to keep the file a sensible size.` : '')
    photoPanel.hidden = false
  } catch {
    if (request === photoRequest) {
      showPhotoError('Something went wrong while hiding the message. Try another photo.')
    }
  } finally {
    photoPick.disabled = false
    photoPick.textContent = 'Hide in a photo'
    photoInput.value = ''
  }
}

photoPick.addEventListener('click', () => photoInput.click())
photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0]
  if (file !== undefined) {
    void makePhoto(file)
  }
})

byId('seal-photo-download', HTMLButtonElement).addEventListener('click', () => {
  if (photoUrl === null) {
    return
  }
  const link = document.createElement('a')
  link.href = photoUrl
  link.download = 'photo.png' // a plain name: a hidden message shouldn't be announced by its file name
  document.body.append(link)
  link.click()
  link.remove()
})

// ---------- Ghost QR: a QR code of an ordinary link, with the sealed message in its pixels ----------

const ghostToggle = byId('seal-ghost-toggle', HTMLButtonElement)
const ghostPanel = byId('seal-ghost-panel', HTMLDivElement)
const ghostLink = byId('ghost-link', HTMLInputElement)
const ghostMake = byId('ghost-make', HTMLButtonElement)
const ghostError = byId('ghost-error', HTMLParagraphElement)
const ghostResult = byId('ghost-result', HTMLDivElement)
const ghostPreview = byId('ghost-preview', HTMLImageElement)
const ghostNote = byId('ghost-note', HTMLParagraphElement)
let ghostUrl: string | null = null
// Bumped when the sealed message or the link changes; a ghost QR still being made for older input is dropped
let ghostRequest = 0

/** Forget the last ghost QR (keeps the typed link). */
function clearGhostResult(): void {
  ghostRequest++
  ghostResult.hidden = true
  ghostError.textContent = ''
  ghostPreview.removeAttribute('src')
  if (ghostUrl !== null) {
    URL.revokeObjectURL(ghostUrl)
    ghostUrl = null
  }
}

/** Close the ghost QR panel (called whenever the sealed message changes). */
function hideGhost(): void {
  clearGhostResult()
  ghostPanel.hidden = true
  ghostToggle.setAttribute('aria-expanded', 'false')
}

async function makeGhost(): Promise<void> {
  clearGhostResult()
  const request = ghostRequest
  const link = checkGhostLink(ghostLink.value)
  if (!link.ok) {
    ghostError.textContent = link.error
    return
  }
  ghostMake.disabled = true
  ghostMake.textContent = 'Making…'
  try {
    const { makeQrGrid } = await import('./lib/qr')
    if (request !== ghostRequest) {
      return // the sealed message or the link changed while the QR code library loaded
    }
    const grid = makeQrGrid(link.value)
    const image = grid.ok ? makeGhostImage(grid.value, sealOutput.value) : grid
    if (!image.ok) {
      ghostError.textContent = image.error
      return
    }
    const png = await encodePng(image.value)
    if (request !== ghostRequest) {
      return // the sealed message or the link changed meanwhile
    }
    ghostUrl = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
    ghostPreview.src = ghostUrl
    ghostNote.textContent =
      `Opens ${link.value} when scanned. ${image.value.width} × ${image.value.height} PNG (${fileSize(png.length)}). ` +
      'Send it as a file to keep the hidden message.'
    ghostResult.hidden = false
  } catch {
    if (request === ghostRequest) {
      ghostError.textContent = "Couldn't make the ghost QR. Check your connection, then reload the page."
    }
  } finally {
    ghostMake.disabled = false
    ghostMake.textContent = 'Make ghost QR'
  }
}

ghostToggle.addEventListener('click', () => {
  if (ghostPanel.hidden) {
    ghostPanel.hidden = false
    ghostToggle.setAttribute('aria-expanded', 'true')
    ghostLink.focus()
  } else {
    hideGhost()
  }
})
ghostLink.addEventListener('input', clearGhostResult)
ghostLink.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault()
    void makeGhost()
  }
})
ghostMake.addEventListener('click', () => void makeGhost())

byId('ghost-download', HTMLButtonElement).addEventListener('click', () => {
  if (ghostUrl === null) {
    return
  }
  const anchor = document.createElement('a')
  anchor.href = ghostUrl
  anchor.download = 'qr-code.png' // a plain name, like any other QR code
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
})

// ---------- Hide in text: the sealed message as invisible characters in ordinary text ----------

const textToggle = byId('seal-text-toggle', HTMLButtonElement)
const textPanel = byId('seal-text-panel', HTMLDivElement)
const textCover = byId('text-cover', HTMLTextAreaElement)
const textError = byId('text-error', HTMLParagraphElement)
const textResult = byId('text-result', HTMLDivElement)
const textOutput = byId('text-output', HTMLTextAreaElement)
const textNote = byId('text-note', HTMLParagraphElement)
const textCopyStatus = byId('text-copy-status', HTMLParagraphElement)

/** Forget the last result (keeps the typed text). */
function clearTextResult(): void {
  textResult.hidden = true
  textError.textContent = ''
  textOutput.value = ''
  textCopyStatus.textContent = ''
}

/** Close the panel (called whenever the sealed message changes). */
function hideText(): void {
  clearTextResult()
  textPanel.hidden = true
  textToggle.setAttribute('aria-expanded', 'false')
}

function makeText(): void {
  clearTextResult()
  const made = hideInText(textCover.value, sealOutput.value)
  if (!made.ok) {
    textError.textContent = made.error
    return
  }
  const added = made.value.length - textCover.value.length
  textOutput.value = made.value
  textNote.textContent =
    `Looks exactly like your text, with ${added.toLocaleString('en-US')} invisible characters added. ` +
    'Some apps remove invisible characters or count them toward a length limit, so open it once after sending to check.'
  textResult.hidden = false
  reveal(textOutput)
}

textToggle.addEventListener('click', () => {
  if (textPanel.hidden) {
    textPanel.hidden = false
    textToggle.setAttribute('aria-expanded', 'true')
    textCover.focus()
  } else {
    hideText()
  }
})
textCover.addEventListener('input', clearTextResult)
byId('text-make', HTMLButtonElement).addEventListener('click', makeText)
wireCopyButton(byId('text-copy', HTMLButtonElement), textCopyStatus, () => ({ ok: true, value: textOutput.value }))

// ---------- Open ----------

const openForm = byId('open-form', HTMLFormElement)
const openSealed = byId('open-sealed', HTMLTextAreaElement)
const openPassword = byId('open-password', HTMLInputElement)
const openError = byId('open-error', HTMLParagraphElement)
const openSubmit = byId('open-submit', HTMLButtonElement)
const openResult = byId('open-result', HTMLElement)
const openOutput = byId('open-output', HTMLDivElement)
const openPhotoStatus = byId('open-photo-status', HTMLParagraphElement)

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
  // Text with a message hidden in it opens like the sealed message itself
  const found = revealFromText(checked.value.sealed)
  if (found !== null && !found.ok) {
    openError.textContent = found.error
    return
  }
  const sealed = found === null ? checked.value.sealed : found.value
  const revision = openRevision
  setBusy(openSubmit, true, 'Open message', 'Opening…')
  try {
    const opened = await unseal(sealed, checked.value.password)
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

// ---------- Open from a photo: find a sealed message hidden in a PNG ----------

/** Larger files can't be PNGs ghostink would open (40 megapixels at most). */
const MAX_PHOTO_FILE_BYTES = 200_000_000
const openPhotoPick = byId('open-photo-pick', HTMLButtonElement)
const openPhotoInput = byId('open-photo-input', HTMLInputElement)
// A photo result replaces the sealed message box, so only things that change that box
// (typing in it, a share link, another photo) make a photo still being read out of date.
// Typing the password doesn't.
let openPhotoRequest = 0

openSealed.addEventListener('input', () => {
  openPhotoRequest++
  openPhotoStatus.textContent = ''
})

async function openFromPhoto(file: File): Promise<void> {
  openRevision++ // an open still running belongs to the old sealed message
  openPhotoRequest++
  const request = openPhotoRequest
  openResult.hidden = true
  openOutput.textContent = ''
  openError.textContent = ''
  openPhotoStatus.textContent = 'Looking for a hidden message…'
  openPhotoPick.disabled = true
  try {
    if (file.size > MAX_PHOTO_FILE_BYTES) {
      openPhotoStatus.textContent = ''
      openError.textContent = 'This file is too large to be a ghostink photo.'
      return
    }
    // Read the file's exact bytes (never through canvas, which can add noise)
    const decoded = await decodePng(new Uint8Array(await file.arrayBuffer()))
    if (request !== openPhotoRequest) {
      return // the sealed message box changed while the photo was being read
    }
    const found = decoded.ok ? revealSealed(decoded.value) : decoded
    if (!found.ok) {
      openPhotoStatus.textContent = ''
      // The usual way a ghostink photo stops being a PNG: a chat app converted it
      openError.textContent =
        found.error === NOT_PNG
          ? "This isn't a PNG file. ghostink photos are PNGs; if it came through a chat app, it was probably converted on the way: ask for it to be sent as a file."
          : found.error
      return
    }
    openSealed.value = found.value
    openPhotoStatus.textContent = 'Found a sealed message in the photo. Enter the password to open it.'
    openPassword.focus()
  } catch {
    if (request === openPhotoRequest) {
      openPhotoStatus.textContent = ''
      openError.textContent = "ghostink couldn't read this file."
    }
  } finally {
    openPhotoPick.disabled = false
    openPhotoInput.value = ''
  }
}

openPhotoPick.addEventListener('click', () => openPhotoInput.click())
openPhotoInput.addEventListener('change', () => {
  const file = openPhotoInput.files?.[0]
  if (file !== undefined) {
    void openFromPhoto(file)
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
  openPhotoRequest++ // so does a photo still being read
  openResult.hidden = true
  openOutput.textContent = ''
  openPhotoStatus.textContent = ''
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

// ---------- Cipher Lab: the classic ciphers, and how fast they crack ----------

const labForm = byId('lab-form', HTMLFormElement)
const labShiftRow = byId('lab-shift-row', HTMLDivElement)
const labShift = byId('lab-shift', HTMLInputElement)
const labShiftValue = byId('lab-shift-value', HTMLOutputElement)
const labInput = byId('lab-input', HTMLTextAreaElement)
const labError = byId('lab-error', HTMLParagraphElement)
const labResult = byId('lab-result', HTMLElement)
const labOutput = byId('lab-output', HTMLDivElement)
const labCrack = byId('lab-crack', HTMLElement)
const labCrackExplain = byId('lab-crack-explain', HTMLParagraphElement)
const labGuesses = byId('lab-guesses', HTMLOListElement)
const GUESSES_SHOWN = 5

wireCopyButton(byId('lab-copy', HTMLButtonElement), byId('lab-copy-status', HTMLParagraphElement), () => ({
  ok: true,
  value: labOutput.textContent ?? '',
}))

/** The checked value of a radio group in the Lab form. */
function radioValue(name: string): string {
  const group = labForm.elements.namedItem(name)
  return group instanceof RadioNodeList ? group.value : ''
}

/** One line of the crack list: a label ("Shift 3") and the text it gives. */
function guessItem(label: string, text: string, best: boolean): HTMLLIElement {
  const item = document.createElement('li')
  const name = document.createElement('span')
  name.className = 'guess-label'
  name.textContent = label
  const value = document.createElement('span')
  value.className = best ? 'guess-text ink' : 'guess-text'
  value.textContent = text // textContent: pasted text is never treated as HTML
  item.append(name, value)
  return item
}

function renderLab(): void {
  const cipher = radioValue('lab-cipher')
  const direction: Direction = radioValue('lab-direction') === 'decode' ? 'decode' : 'encode'
  const shift = Number(labShift.value)
  if (!isClassicAlgorithm(cipher)) {
    return
  }
  labShiftRow.hidden = cipher !== 'Caesar'
  labShiftValue.textContent = String(shift)
  labError.textContent = ''
  labResult.hidden = true
  labCrack.hidden = true
  labGuesses.replaceChildren()

  const text = labInput.value
  if (text === '') {
    return
  }
  const result = runCipher(cipher, direction, text, shift)
  if (!result.ok) {
    labError.textContent = result.error
    return
  }
  labOutput.textContent = result.value
  labResult.hidden = false

  // The crack always works on the scrambled side: the result when encoding, the text when decoding
  const scrambled = direction === 'encode' ? result.value : text
  const plain = direction === 'encode' ? text : result.value
  if (cipher === 'Caesar') {
    const guesses = crackCaesar(scrambled)
    if (guesses.length === 0) {
      labCrackExplain.textContent = 'Nothing to crack: Caesar only changes the letters A to Z.'
    } else {
      const letters = letterCounts(scrambled).reduce((sum, n) => sum + n, 0)
      labCrackExplain.textContent =
        `ghostink tried all 26 shifts on the ${direction === 'encode' ? 'result' : 'text'} and ranked them by how much the letters look like English, without knowing the shift.` +
        (letters < MIN_CRACK_LETTERS
          ? ` With only ${letters} letters the ranking is often wrong. Longer English text usually puts the right shift first, but no ranking is guaranteed.`
          : '')
      labGuesses.replaceChildren(
        ...guesses.slice(0, GUESSES_SHOWN).map((guess, i) => guessItem(`Shift ${guess.shift}`, guess.text, i === 0)),
      )
    }
  } else if (cipher === 'Reverse') {
    labCrackExplain.textContent = "There's no key to guess: reading it backwards undoes it."
    labGuesses.replaceChildren(guessItem('Backwards', plain, true))
  } else {
    labCrackExplain.textContent = "There's no key at all: Base64 is a public standard, and every computer can decode it."
    labGuesses.replaceChildren(guessItem('Decoded', plain, true))
  }
  labCrack.hidden = false
}

labForm.addEventListener('input', renderLab)
labForm.addEventListener('change', renderLab)
labForm.addEventListener('submit', (event) => event.preventDefault())
renderLab()

// ---------- Theme: Auto follows the system; Light and Dark are remembered ----------

const themeSwitch = document.querySelector('.theme-switch')
const themeColorTags = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
const systemColors = themeColorTags.map((tag) => tag.content)

/** The saved theme; "auto" if there is none or storage is blocked. */
function savedTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY))
  } catch {
    return 'auto'
  }
}

function applyTheme(theme: Theme): void {
  if (theme === 'auto') {
    delete document.documentElement.dataset.theme
  } else {
    document.documentElement.dataset.theme = theme
  }
  // The browser bar follows the page: one colour when forced, the system's otherwise
  themeColorTags.forEach((tag, i) => {
    tag.content = theme === 'auto' ? systemColors[i] : THEME_COLORS[theme]
  })
}

function saveTheme(theme: Theme): void {
  try {
    if (theme === 'auto') {
      localStorage.removeItem(THEME_KEY)
    } else {
      localStorage.setItem(THEME_KEY, theme)
    }
  } catch {
    // Storage blocked: the choice still applies until the page is closed
  }
}

if (themeSwitch instanceof HTMLFieldSetElement) {
  const current = savedTheme()
  const radio = themeSwitch.querySelector<HTMLInputElement>(`input[value="${current}"]`)
  if (radio !== null) {
    radio.checked = true
  }
  applyTheme(current)
  themeSwitch.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement) {
      const theme = parseTheme(event.target.value)
      applyTheme(theme)
      saveTheme(theme)
    }
  })
}