const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function historyChart(canvas, readout) {
  const style = getComputedStyle(canvas);
  const colors = ["--green", "--blue", "--red", "--amber", "--violet", "--cyan", "--pink", "--lime"]
    .map((name) => style.getPropertyValue(name).trim());
  const labelColor = style.getPropertyValue("--muted").trim();
  const gridColor = style.getPropertyValue("--line").trim();
  const cursorColor = style.getPropertyValue("--line-strong").trim();
  let points = [];
  let selected = 0;
  const left = 39,
    right = 12,
    top = 14,
    bottom = 32;

  function draw() {
    if (!points.length) return;
    const width = Math.round(canvas.clientWidth),
      height = Math.round(canvas.clientHeight);
    if (width < 2 || height < 2) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    const max = Math.max(4, ...points.at(-1).counts);
    const rough = max / 4,
      magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = ([1, 2, 2.5, 5, 10].find((s) => s * magnitude >= rough) || 10) * magnitude;
    const ceiling = Math.ceil(max / step) * step;
    const x = (n) => left + ((width - left - right) * n) / Math.max(1, points.length - 1);
    const y = (v) => height - bottom - (v / ceiling) * (height - top - bottom);
    ctx.font = '12px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = labelColor;
    ctx.textAlign = "right";
    for (let tick = 0; tick <= ceiling; tick += step) {
      ctx.fillText(String(tick), left - 8, y(tick) + 4);
      ctx.strokeStyle = gridColor;
      ctx.beginPath();
      ctx.moveTo(left, y(tick));
      ctx.lineTo(width - right, y(tick));
      ctx.stroke();
    }
    const labels = Math.min(points.length, width < 360 ? 3 : 4);
    for (let i = 0; i < labels; i++) {
      const n = Math.round((i * (points.length - 1)) / Math.max(1, labels - 1));
      ctx.textAlign = i === 0 ? "left" : i === labels - 1 ? "right" : "center";
      ctx.fillText(shortDate.format(points[n].when), x(n), height - 8);
    }
    colors.forEach((color, chapter) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      points.forEach((point, i) => {
        if (i === 0) ctx.moveTo(x(i), y(point.counts[chapter]));
        else {
          ctx.lineTo(x(i), y(points[i - 1].counts[chapter]));
          ctx.lineTo(x(i), y(point.counts[chapter]));
        }
      });
      ctx.stroke();
    });
    ctx.lineWidth = 1;
    ctx.strokeStyle = cursorColor;
    ctx.beginPath();
    ctx.moveTo(x(selected), top);
    ctx.lineTo(x(selected), height - bottom);
    ctx.stroke();
    colors.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x(selected), y(points[selected].counts[i]), 3.5, 0, 2 * Math.PI);
      ctx.fill();
    });
    const point = points[selected];
    readout.textContent =
      shortDate.format(point.when) +
      "  ·  " +
      point.counts.map((v, i) => `Ch. ${i + 1}  ${v}`).join("   /   ");
  }
  canvas.addEventListener("pointermove", (event) => {
    if (!points.length) return;
    const box = canvas.getBoundingClientRect();
    const next = Math.max(
      0,
      Math.min(
        points.length - 1,
        Math.round(((event.clientX - box.left - left) / (box.width - left - right)) * (points.length - 1)),
      ),
    );
    if (next !== selected) {
      selected = next;
      draw();
    }
  });
  canvas.addEventListener("keydown", (event) => {
    const destinations = {
      ArrowLeft: selected - 1,
      ArrowRight: selected + 1,
      Home: 0,
      End: points.length - 1,
    };
    if (!(event.key in destinations)) return;
    event.preventDefault();
    selected = Math.max(0, Math.min(points.length - 1, destinations[event.key]));
    draw();
  });
  new ResizeObserver(draw).observe(canvas);
  return (data) => {
    points = data;
    selected = points.length - 1;
    draw();
  };
}
