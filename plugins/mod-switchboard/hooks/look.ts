// The pictures the pane draws where a surface takes a vector drawing: the pill
// switch. Made here from plain shapes, so nothing is loaded from outside.

export type Pill = 'on' | 'off' | 'working'

// Twice the size it is drawn at, so the edges stay sharp.
const W = 88
const H = 44

// The knob and the track follow the light or dark look of the app.
const STYLE = `<style>
.rim{stop-color:#1d1c1b}.rim2{stop-color:#4e4c4a}
.off1{stop-color:#2a2928}.off2{stop-color:#343332}
.on1{stop-color:#3f8a30}.on2{stop-color:#5bb146}
.k1{stop-color:#55524f}.k2{stop-color:#3a3836}
.e1{stop-color:#75716d}.e2{stop-color:#262524}
@media (prefers-color-scheme:light){
.rim{stop-color:#b9b6b1}.rim2{stop-color:#e4e2de}
.off1{stop-color:#cfccc7}.off2{stop-color:#dedbd6}
.on1{stop-color:#449635}.on2{stop-color:#62bb4d}
.k1{stop-color:#ffffff}.k2{stop-color:#ece9e5}
.e1{stop-color:#ffffff}.e2{stop-color:#b3afa9}
}
</style>`

const fade = (id: string, from: string, to: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="${from}"/><stop offset="1" class="${to}"/></linearGradient>`

export function pill(state: Pill): string {
  const isOn = state === 'on'
  const knob = state === 'working' ? W / 2 : isOn ? W - H / 2 : H / 2
  const defs = [
    fade('rim', 'rim', 'rim2'),
    isOn ? fade('track', 'on1', 'on2') : fade('track', 'off1', 'off2'),
    fade('face', 'k1', 'k2'),
    fade('edge', 'e1', 'e2'),
    '<radialGradient id="shade"><stop offset=".72" stop-color="#000" stop-opacity=".42"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>',
    `<clipPath id="inside"><rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="${H / 2 - 2}"/></clipPath>`,
  ].join('')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W / 2}" height="${H / 2}">`,
    STYLE,
    `<defs>${defs}</defs>`,
    `<rect width="${W}" height="${H}" rx="${H / 2}" fill="url(#rim)"/>`,
    `<rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="${H / 2 - 2}" fill="url(#track)"/>`,
    `<g clip-path="url(#inside)"><circle cx="${knob}" cy="${H / 2 + 2}" r="25" fill="url(#shade)"/></g>`,
    `<circle cx="${knob}" cy="${H / 2}" r="19" fill="url(#edge)"/>`,
    `<circle cx="${knob}" cy="${H / 2}" r="17.4" fill="url(#face)"/>`,
    '</svg>',
  ].join('')
}

export const PILL_WIDTH = W / 2
export const PILL_HEIGHT = H / 2
