import '@testing-library/jest-dom/vitest'

// jsdom lacks the modal dialog methods; mirror the open/hidden presentation so role queries match browsers.
if (typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
    this.removeAttribute('hidden')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.setAttribute('hidden', '')
  }
}
