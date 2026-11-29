import './style.css'

const app = document.querySelector<HTMLDivElement>('#app')
if (app) {
  const title = document.createElement('h1')
  title.textContent = 'ghostink'
  const note = document.createElement('p')
  note.textContent = 'Encrypt a message, then hide it in plain sight.'
  app.append(title, note)
}