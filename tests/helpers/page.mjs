// jsdom setup shared by the tests.
//
// The game modules only touch the document when a factory is called, so these
// globals can be set up before the first call into them. The 2D canvas context
// is a stub: the tests check geometry, materials and DOM text, never pixels.
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

export const indexHtml = () =>
  fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

const gradient = { addColorStop() {} };
export const ctx2d = {
  fillStyle: null,
  createRadialGradient: () => gradient, createLinearGradient: () => gradient,
  fillRect() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {},
  moveTo() {}, lineTo() {}, stroke() {}, fillText() {}, drawImage() {},
  save() {}, restore() {},
};

// An empty page: enough for the world and simulation modules.
export function plainPage() {
  const dom = new JSDOM('<body></body>');
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ctx2d;
  return dom;
}

// The real index.html: needed by the HUD and the full boot.
export function pageWithMarkup() {
  const dom = new JSDOM(indexHtml(), { url: 'https://example.test/' });
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  globalThis.HTMLElement = dom.window.HTMLElement;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ctx2d;
  return dom;
}
