import { geoCircle, geoDistance, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import type { FeatureCollection, Geometry } from 'geojson';
import { copy } from './site';
import worldAsset from 'world-atlas/countries-50m.json?url';

type Place = { country?: string; latitude?: number; longitude?: number; name: string };
const labels = new Map(Object.entries(getNumericCodes()).map(([code, numeric]) => [numeric, code]));
let geography: Promise<FeatureCollection<Geometry>> | undefined;
const world = () => geography ??= fetch(worldAsset).then(response => {
  if (!response.ok) throw new Error('Map data unavailable');
  return response.json() as Promise<Topology<{ countries: GeometryCollection }>>;
}).then(value => feature(value, value.objects.countries));

export async function renderGlobe(host: HTMLElement, places: Place[], t: typeof copy.en | typeof copy.pt) {
  const panel = document.createElement('section');
  panel.className = 'globe-panel';
  panel.setAttribute('aria-label', t.mapLabel);
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 920;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', t.mapLabel);
  const placeList = document.createElement('ul');
  placeList.className = 'sr-only';
  placeList.setAttribute('aria-label', t.countryList);
  for (const place of places) {
    const item = document.createElement('li');
    item.textContent = place.name;
    placeList.append(item);
  }
  const controls = document.createElement('div');
  controls.className = 'globe-controls';
  const instructions = document.createElement('p');
  instructions.textContent = t.rotate;
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'button';
  reset.textContent = t.reset;
  controls.append(instructions, reset);
  panel.append(canvas, controls, placeList);
  host.replaceChildren(panel);
  const c = canvas.getContext('2d');
  if (!c) return;
  let countries: FeatureCollection<Geometry>;
  try { countries = await world(); } catch { panel.remove(); return; }
  if (!canvas.isConnected) return;
  const visited = new Set(places.map(place => place.country));
  const projection = geoOrthographic().translate([620, 460]).scale(413);
  const path = geoPath(projection, c);
  const grid = geoGraticule10();
  const sphere = { type: 'Sphere' } as const;
  const center = places.find(place => place.longitude !== undefined && place.latitude !== undefined);
  const [originX, originY] = center ? [-center.longitude!, -center.latitude!] : [9, -35];
  let [x, y] = [originX, originY];
  let frame = 0;
  let prior: [number, number] | null = null;
  const pointGeometry = geoCircle().radius(.8);
  function draw() {
    const dark = document.documentElement.dataset.theme === 'dark'
      || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    projection.rotate([x, y]);
    c!.clearRect(0, 0, 1240, 920);
    c!.beginPath(); path(sphere); c!.fillStyle = dark ? '#212c40' : '#e7edf8'; c!.fill();
    c!.strokeStyle = dark ? '#63708d' : '#a9b9d1'; c!.lineWidth = 2; c!.stroke();
    c!.beginPath(); path(grid); c!.strokeStyle = dark ? '#455575' : '#c4cee0'; c!.lineWidth = 1.1; c!.stroke();
    for (const country of countries.features) {
      c!.beginPath(); path(country);
      const code = labels.get(Number(country.id));
      const active = !!code && visited.has(code);
      c!.fillStyle = active ? (dark ? '#94b0ff' : '#406cc1') : (dark ? '#424955' : '#c9cfcc');
      c!.fill();
      c!.strokeStyle = dark ? '#202835' : '#f7f7f3'; c!.stroke();
    }
    for (const place of places) {
      if (typeof place.longitude !== 'number' || typeof place.latitude !== 'number') continue;
      const position: [number, number] = [place.longitude, place.latitude];
      if (geoDistance(position, [-x, -y]) > Math.PI / 2) continue;
      c!.beginPath(); path(pointGeometry.center(position)());
      c!.fillStyle = dark ? '#fff1c8' : '#ffd76c'; c!.fill();
      c!.lineWidth = 2; c!.strokeStyle = '#294273'; c!.stroke();
    }
  }
  function redraw() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }
  function rotate(dx: number, dy: number) {
    x = (x + dx) % 360;
    y = Math.max(-85, Math.min(85, y + dy));
    redraw();
  }
  canvas.addEventListener('pointerdown', event => {
    prior = [event.clientX, event.clientY];
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!prior) return;
    rotate((event.clientX - prior[0]) * .48, (prior[1] - event.clientY) * .48);
    prior = [event.clientX, event.clientY];
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(event, () => { prior = null; });
  }
  canvas.addEventListener('keydown', event => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] };
    if (step[event.key]) { event.preventDefault(); rotate(...step[event.key]); }
  });
  reset.addEventListener('click', () => { [x, y] = [originX, originY]; redraw(); });
  const updateTheme = () => {
    if (canvas.isConnected) redraw();
    else window.removeEventListener('site-theme-changed', updateTheme);
  };
  window.addEventListener('site-theme-changed', updateTheme);
  draw();
}

function getNumericCodes() {
  const codes = 'AF004 AL008 DZ012 AS016 AD020 AO024 AI660 AQ010 AG028 AR032 AM051 AW533 AU036 AT040 AZ031 BS044 BH048 BD050 BB052 BY112 BE056 BZ084 BJ204 BM060 BT064 BO068 BA070 BW072 BR076 IO086 BN096 BG100 BF854 BI108 CV132 KH116 CM120 CA124 KY136 CF140 TD148 CL152 CN156 CO170 KM174 CG178 CD180 CK184 CR188 CI384 HR191 CU192 CY196 CZ203 DK208 DJ262 DM212 DO214 EC218 EG818 SV222 GQ226 ER232 EE233 SZ748 ET231 FK238 FO234 FJ242 FI246 FR250 GF254 PF258 GA266 GM270 GE268 DE276 GH288 GI292 GR300 GL304 GD308 GP312 GU316 GT320 GN324 GW624 GY328 HT332 HN340 HK344 HU348 IS352 IN356 ID360 IR364 IQ368 IE372 IL376 IT380 JM388 JP392 JO400 KZ398 KE404 KI296 KP408 KR410 KW414 KG417 LA418 LV428 LB422 LS426 LR430 LY434 LI438 LT440 LU442 MO446 MG450 MW454 MY458 MV462 ML466 MT470 MH584 MQ474 MR478 MU480 YT175 MX484 FM583 MD498 MC492 MN496 ME499 MS500 MA504 MZ508 MM104 NA516 NR520 NP524 NL528 NC540 NZ554 NI558 NE562 NG566 NU570 MK807 NO578 OM512 PK586 PW585 PS275 PA591 PG598 PY600 PE604 PH608 PN612 PL616 PT620 PR630 QA634 RE638 RO642 RU643 RW646 KN659 LC662 VC670 WS882 SM674 ST678 SA682 SN686 RS688 SC690 SL694 SG702 SK703 SI705 SB090 SO706 ZA710 SS728 ES724 LK144 SD729 SR740 SE752 CH756 SY760 TW158 TJ762 TZ834 TH764 TL626 TG768 TO776 TT780 TN788 TR792 TM795 TV798 UG800 UA804 AE784 GB826 US840 UY858 UZ860 VU548 VA336 VE862 VN704 YE887 ZM894 ZW716';
  return Object.fromEntries(codes.split(' ').map(item => [item.slice(0, 2), Number(item.slice(2))])) as Record<string, number>;
}
