import './style.css'
import { checkOpenForm, checkSealForm, passwordHint } from './lib/forms'
import { seal, unseal } from './lib/seal'

/** Find an element by id, or fail loudly if the page and the code disagree. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id)
  if (!(element instanceof type)) {
    throw new Error(`Missing #${id}`)
  }
  return element
}

// ---------- Tabs: Seal and Open, each with its own link (#seal, #open) ----------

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
  return location.hash === '#open' ? 'open' : 'seal'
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
window.addEventListener('hashchange', () => showMode(modeFromHash()))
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

function wireCopyButton(button: HTMLButtonElement, status: HTMLElement, getText: () => string): void {
  let resetTimer: number | undefined
  button.addEventListener('click', async () => {
    window.clearTimeout(resetTimer)
    try {
      await navigator.clipboard.writeText(getText())
      button.textContent = 'Copied'
      status.textContent = ''
    } catch {
      status.textContent = "Couldn't copy. Select the text and copy it yourself."
    }
    resetTimer = window.setTimeout(() => {
      button.textContent = 'Copy'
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
wireCopyButton(byId('seal-copy', HTMLButtonElement), byId('seal-copy-status', HTMLParagraphElement), () => sealOutput.value)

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
    sealOutput.value = sealed.value
    sealResult.hidden = false
    reveal(sealOutput)
  } finally {
    setBusy(sealSubmit, false, 'Seal message', 'Sealing…')
  }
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
wireCopyButton(byId('open-copy', HTMLButtonElement), byId('open-copy-status', HTMLParagraphElement), () => openOutput.textContent ?? '')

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
