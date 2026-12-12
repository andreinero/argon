// The ready-made home screens in Customize. Each one is an ordinary home page: elements, a look
// and (mostly) one of the wallpapers in assets/home. Once it's on your page you can change anything.
//
// Every design has two arrangements, for wide and for tall windows. Positions:
//   x = centre of the element in % of the width, y = top in % of the height, w = width in px
const HOME_SIZES = { wide: [1280, 700], tall: [560, 616] }
const HOME_DESIGNS = [
  { id: 'dunes', name: 'Dunes', art: true,
    look: { bg: '#3a1533', fg: '#fff1dc', accent: '#ff7a4d', card: '#4a1c3c', font: 'futura', radius: 28, border: 0 }, scale: { wide: 115, tall: 100 },
    widgets: [
      [{ type: 'clock', h24: true, date: true, size: 'xl', align: 'center' }, { wide: [50, 5, 620], tall: [50, 5, 520] }],
      [{ type: 'search', size: 'l', placeholder: 'Where to?', button: 'Go' }, { wide: [50, 79, 600], tall: [50, 80, 470] }]] },
  { id: 'swiss', name: 'Swiss',
    look: { bg: '#e3120b', fg: '#ffffff', accent: '#ffffff', card: '#e3120b', font: 'helvetica', radius: 0, border: 4 }, scale: { wide: 150, tall: 130 },
    widgets: [
      [{ type: 'clock', h24: true, date: false, size: 'xl', align: 'left' }, { wide: [50, 3, 1160], tall: [51, 4, 520] }],
      [{ type: 'divider' }, { wide: [50, 41, 1160], tall: [50, 40, 500] }],
      [{ type: 'greeting', timeBased: false, text: 'No ads. No tracking. No news. Just a start page.', size: 'l', align: 'left' }, { wide: [50, 46, 1160], tall: [50, 44, 510] }],
      [{ type: 'search', size: 'm', placeholder: 'Search', button: 'Go' }, { wide: [50, 77, 1160], tall: [50, 84, 500] }]] },
  { id: 'aurora', name: 'Aurora', art: true,
    look: { bg: '#06131f', fg: '#eafff6', accent: '#4dffb8', card: '#0a2030', font: 'didot', radius: 16, border: 1 }, scale: { wide: 125, tall: 115 },
    widgets: [
      [{ type: 'greeting', timeBased: false, text: 'Quiet hours.', size: 'xl', align: 'center' }, { wide: [50, 9, 900], tall: [50, 10, 540] }],
      [{ type: 'weather', place: '', units: 'c', days: true, size: 'm' }, { wide: [50, 56, 580], tall: [50, 57, 490] }]] },
  { id: 'tiles', name: 'Bauhaus', art: true,
    look: { bg: '#f4ead7', fg: '#14130f', accent: '#e4432d', card: '#f4ead7', font: 'futura', radius: 0, border: 5, shadow: true }, scale: { wide: 150, tall: 140 },
    widgets: [[{ type: 'timer', minutes: 25, size: 'm' }, { wide: [50, 10, 620], tall: [50, 13, 430] }]] },
  { id: 'city', name: 'Night city', art: true,
    look: { bg: '#120d2b', fg: '#ffe9c9', accent: '#ff5fa2', card: '#1b1440', font: 'condensed', radius: 6, border: 2 }, scale: { wide: 120, tall: 120 },
    widgets: [
      [{ type: 'clock', h24: true, date: true, size: 'xl', align: 'right' }, { wide: [74, 5, 560], tall: [50, 5, 500] }],
      [{ type: 'todo', label: 'Tonight', list: '0|Finish the mix\n0|Call Mia back\n0|Sleep (maybe)', size: 'm' }, { wide: [76, 51, 500], tall: [50, 51, 480] }]] },
  { id: 'terminal', name: 'Terminal',
    look: { bg: '#050805', fg: '#39ff88', accent: '#39ff88', card: '#050805', font: 'mono', radius: 0, border: 2 }, scale: { wide: 130, tall: 120 },
    widgets: [
      [{ type: 'greeting', timeBased: false, text: '> hello, world_', size: 'm', align: 'left' }, { wide: [26, 21, 540], tall: [50, 6, 500] }],
      [{ type: 'clock', h24: true, seconds: true, date: false, size: 'l', align: 'left' }, { wide: [26, 33, 540], tall: [50, 17, 500] }],
      [{ type: 'search', size: 'm', placeholder: 'open', button: '↵' }, { wide: [26, 64, 540] }],
      [{ type: 'todo', label: '~/today', list: '1|git push\n1|touch grass\n0|fix the bug\n0|fix the fix', size: 'm' }, { wide: [74, 21, 540], tall: [50, 41, 500] }]] },
  { id: 'marble', name: 'Marble', art: true,
    look: { bg: '#1b0b3b', fg: '#ffffff', accent: '#ffffff', card: '#2a0f52', font: 'impact', radius: 22, border: 0 }, scale: { wide: 150, tall: 150 },
    widgets: [
      [{ type: 'clock', h24: true, date: false, size: 'xl', align: 'center' }, { wide: [50, 22, 700], tall: [50, 24, 556] }],
      [{ type: 'search', size: 'm', placeholder: 'Anything', button: '→' }, { wide: [50, 80, 620], tall: [50, 82, 480] }]] },
  { id: 'waves', name: 'Waves', art: true,
    look: { bg: '#fbf4e4', fg: '#12264f', accent: '#d9482b', card: '#fbf4e4', font: 'baskerville', radius: 4, border: 3 }, scale: { wide: 140, tall: 125 },
    widgets: [[{ type: 'calendar', weekStart: 'mon', size: 'm' }, { wide: [50, 13, 540], tall: [50, 14, 440] }]] },
  { id: 'pixel', name: 'Pixel', art: true,
    look: { bg: '#2b2a5c', fg: '#fff4d6', accent: '#ffc184', card: '#2b2a5c', font: 'courier', radius: 0, border: 5, shadow: true }, scale: { wide: 125, tall: 125 },
    widgets: [
      [{ type: 'greeting', timeBased: false, text: 'PRESS START', size: 'xl', align: 'center' }, { wide: [50, 5, 900], tall: [50, 5, 556] }],
      [{ type: 'links', view: 'icons', size: 'm', items: [{ title: 'Maps', url: 'https://www.openstreetmap.org' }, { title: 'Music', url: 'https://music.youtube.com' }, { title: 'Games', url: 'https://itch.io' }, { title: 'Forum', url: 'https://www.reddit.com' }] }, { wide: [50, 53, 560], tall: [50, 53, 500] }],
      [{ type: 'search', size: 'm', placeholder: 'Enter quest', button: 'A' }, { wide: [50, 79, 560], tall: [50, 79, 500] }]] },
  { id: 'planet', name: 'Saturn', art: true,
    look: { bg: '#070512', fg: '#fff0e0', accent: '#ff9a6b', card: '#140b2a', font: 'copperplate', radius: 40, border: 2 }, scale: { wide: 125, tall: 115 },
    widgets: [
      [{ type: 'greeting', timeBased: false, text: 'Out of office', size: 'l', align: 'center' }, { wide: [50, 5, 900], tall: [50, 5, 540] }],
      [{ type: 'clock', h24: true, date: true, size: 'l', align: 'center' }, { wide: [50, 70, 620], tall: [50, 70, 520] }]] },
  { id: 'paper', name: 'Paper hills', art: true,
    look: { bg: '#fbe6d4', fg: '#33265c', accent: '#f4743b', card: '#fff6ec', font: 'rounded', radius: 24, border: 0, shadow: true }, scale: { wide: 120, tall: 120 },
    widgets: [
      [{ type: 'clock', h24: true, date: true, size: 'l', align: 'left' }, { wide: [25, 8, 500], tall: [50, 6, 490] }],
      [{ type: 'todo', label: 'Today', list: '1|Water the plants\n0|Buy strawberries\n0|Dinner with Ben', size: 'm' }, { wide: [25, 43, 500], tall: [50, 48, 470] }]] },
  { id: 'contour', name: 'Trail map', art: true,
    look: { bg: '#12332b', fg: '#fff3d4', accent: '#ffb84d', card: '#0d2620', font: 'typewriter', radius: 8, border: 2 }, scale: { wide: 125, tall: 120 },
    widgets: [
      [{ type: 'greeting', timeBased: false, text: 'Get lost.', size: 'xl', align: 'center' }, { wide: [50, 7, 900], tall: [50, 8, 540] }],
      [{ type: 'weather', place: '', units: 'c', days: true, size: 'm' }, { wide: [50, 33, 560], tall: [50, 33, 480] }],
      [{ type: 'search', size: 'm', placeholder: 'Next trail', button: 'Go' }, { wide: [50, 81, 560], tall: [50, 82, 480] }]] },
]

// a design as a normal home page, arranged for the shape of this window. What you already
// typed into the same kind of element (tasks, links, your city) comes along.
function buildDesign(d, current) {
  const shape = innerWidth / innerHeight < 1.15 ? 'tall' : 'wide'
  const keep = { todo: ['list'], links: ['items'], weather: ['place', 'units'], calendar: ['weekStart'], clock: ['h24'] }
  return {
    design: d.id,
    widgets: d.widgets.filter(([, pos]) => pos[shape]).map(([w, pos]) => {
      const [cx, y, width] = pos[shape], out = { id: uid(), ...structuredClone(w), cx, y, w: width }
      const mine = current?.widgets?.find((x) => x.type === w.type)
      for (const k of keep[w.type] || []) if (mine && mine[k] !== undefined && mine[k] !== '' && mine[k]?.length !== 0) out[k] = structuredClone(mine[k])
      return out
    }),
    style: { ...DEFAULT_STYLE, shadow: false, ...d.look, scale: d.scale[shape], image: !!d.art, art: d.art ? d.id : '', bgFile: '', imageDim: 0, imageBlur: 0,
      layout: 'free', refW: HOME_SIZES[shape][0], refH: HOME_SIZES[shape][1] },
  }
}
