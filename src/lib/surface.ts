export function drawSurface(canvas: HTMLCanvasElement, dark: boolean) {
  const c = canvas.getContext('2d');
  if (!c) return;
  const w = canvas.width;
  const h = canvas.height;
  c.clearRect(0, 0, w, h);
  const wash = c.createLinearGradient(0, 0, w, h);
  wash.addColorStop(0, dark ? '#27344d' : '#eff2f8');
  wash.addColorStop(1, dark ? '#1b2435' : '#dbe3f1');
  c.fillStyle = wash;
  c.fillRect(0, 0, w, h);
  c.fillStyle = dark ? '#53688e' : '#9daed0';
  for (let x = 25; x < w; x += 35) {
    for (let y = 25; y < h; y += 35) {
      c.beginPath();
      c.arc(x, y, 1, 0, Math.PI * 2);
      c.fill();
    }
  }
  const point = (x: number, y: number) => {
    const r = Math.hypot(x, y);
    const z = Math.cos(r) * Math.exp(-r / 8);
    return [w / 2 + (x - y) * 24, h * .53 + (x + y) * 11 - z * 155] as const;
  };
  for (const transpose of [false, true]) {
    c.strokeStyle = transpose ? (dark ? '#97b5ff92' : '#335bada4') : (dark ? '#829bdc75' : '#31559b76');
    c.lineWidth = 1.65;
    for (let line = -9; line <= 9; line += .48) {
      c.beginPath();
      for (let step = 0; step <= 150; step++) {
        const each = -9 + step * 18 / 150;
        const [x, y] = transpose ? point(line, each) : point(each, line);
        if (step === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
  }
  c.strokeStyle = dark ? '#a7bfff70' : '#244a9b50';
  c.strokeRect(25, 25, w - 50, h - 50);
}
