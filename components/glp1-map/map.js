import reports from "./reports.json";
import geography from "./geography.json";

export function mountMap(root) {
  const { places, entries } = reports;
  const { world, europe } = geography;
  const map = root.querySelector("svg");
  const area = root.querySelector(".maparea");
  const select = root.querySelector("select");
  const preview = root.querySelector(".preview");
  const links = root.querySelector("#glp-links");
  const lookup = new Map(entries.map((item) => [item.id, item]));
  const colors = { movement: "var(--route)", incident: "var(--spot)" };
  const categories = { movement: "Reported movement", incident: "Incident" };
  let selected = "china-sa";
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  select.replaceChildren();
  let hideTimer, hoverTimer;
  const activeCountries = new Set(Object.values(places).map((p) => p.country));
  const svg = (parent, tag, attributes = {}) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes))
      element.setAttribute(name, value);
    parent.append(element);
    return element;
  };
  for (const type of ["movement", "incident"]) {
    const group = document.createElement("optgroup");
    group.label = categories[type];
    for (const entry of entries.filter((item) => item.type === type)) {
      const option = document.createElement("option");
      option.value = entry.id;
      option.textContent = entry.title.replace("United Kingdom", "UK");
      group.append(option);
    }
    select.append(group);
  }
  function show(id) {
    const row = lookup.get(id);
    if (!row) return;
    selected = id;
    select.value = id;
    map
      .querySelectorAll("[data-report]")
      .forEach((mark) =>
        mark.classList.toggle("active", mark.dataset.report === id),
      );
    root.querySelector("#glp-when").textContent =
      categories[row.type] + " · " + row.date;
    root.querySelector("#glp-what").textContent = row.product;
    root.querySelector("#glp-evidence").textContent = row.detail;
    links.replaceChildren();
    for (const [name, url] of row.sources) {
      const link = document.createElement("a");
      link.href = url;
      link.textContent = name;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      links.append(link);
    }
  }
  function hide() {
    clearTimeout(hoverTimer);
    clearTimeout(hideTimer);
    preview.hidden = true;
  }
  function leave() {
    clearTimeout(hoverTimer);
    hideTimer = setTimeout(hide, 250);
  }
  preview.addEventListener(
    "pointerenter",
    () => clearTimeout(hideTimer),
    options,
  );
  preview.addEventListener("pointerleave", leave, options);
  root.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") hide();
    },
    options,
  );
  select.addEventListener(
    "change",
    () => {
      hide();
      show(select.value);
    },
    options,
  );
  function pop(row, event) {
    clearTimeout(hideTimer);
    show(row.id);
    const box = area.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    preview.querySelector("a").href = row.sources[0][1];
    preview.querySelector("strong").textContent = row.title;
    preview.querySelector("span").textContent = row.date + " · " + row.product;
    preview.querySelector(".publisher").textContent = row.sources[0][0];
    preview.hidden = false;
    const left = Math.max(
      3,
      Math.min(
        x - preview.offsetWidth / 2,
        box.width - preview.offsetWidth - 3,
      ),
    );
    preview.style.left = left + "px";
    preview.style.top =
      (y + preview.offsetHeight + 4 < box.height
        ? y + 2
        : Math.max(0, y - preview.offsetHeight - 2)) + "px";
  }
  function interactive(layer, row) {
    const mark = svg(layer, "a", {
      "data-report": row.id,
      href: row.sources[0][1],
      target: "_blank",
      rel: "noopener noreferrer",
      class: "cursor-interaction",
      style: "color:" + colors[row.type],
      "aria-label":
        row.title +
        ", " +
        row.product +
        ", " +
        row.date +
        ". Open " +
        row.sources[0][0],
    });
    mark.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      hide();
      hoverTimer = setTimeout(() => pop(row, event), 160);
    });
    mark.addEventListener("pointerleave", leave);
    mark.addEventListener("focus", () => show(row.id));
    let touch = false;
    mark.addEventListener("pointerdown", (event) => {
      touch = event.pointerType === "touch";
    });
    mark.addEventListener("click", (event) => {
      if (touch) {
        event.preventDefault();
        event.stopPropagation();
        hide();
        touch = false;
      }
      show(row.id);
    });
    return mark;
  }
  function drawLand(layer, geo, x, y, scale) {
    const base = svg(layer, "g", {
      transform: "translate(" + x + " " + y + ") scale(" + scale + ")",
    });
    svg(base, "path", {
      d: geo.grid,
      fill: "none",
      stroke: "var(--border)",
      "stroke-width": 0.7 / scale,
      opacity: 0.65,
    });
    for (const [country, d] of geo.land)
      svg(base, "path", {
        d,
        class: "country",
        fill: activeCountries.has(country) ? "var(--visited)" : "var(--land)",
      });
  }
  function label(layer, xy, name, dx, dy, anchor = "middle", size = 12) {
    const text = svg(layer, "text", {
      x: xy[0] + dx,
      y: xy[1] + dy,
      "font-size": size,
      "text-anchor": anchor,
      "dominant-baseline": "middle",
    });
    text.textContent = name;
  }
  function route(layer, row, start, finish, control) {
    const mark = interactive(layer, row);
    const d = "M" + start + " Q" + control + " " + finish;
    svg(mark, "path", {
      class: "halo",
      d,
      stroke: "currentColor",
      fill: "none",
      "stroke-width": 9,
    });
    svg(mark, "path", { class: "line", d });
    const t = 0.61;
    const point = start.map(
      (v, i) =>
        v * (1 - t) ** 2 + 2 * (1 - t) * t * control[i] + t * t * finish[i],
    );
    const tangent = start.map(
      (v, i) => (1 - t) * (control[i] - v) + t * (finish[i] - control[i]),
    );
    const angle = (Math.atan2(tangent[1], tangent[0]) * 180) / Math.PI;
    const small = Math.hypot(start[0] - finish[0], start[1] - finish[1]) < 32;
    svg(mark, "path", {
      d: "M-5,-5L6,0L-5,5L-3,0Z",
      fill: "currentColor",
      transform:
        "translate(" +
        point +
        ") rotate(" +
        angle +
        ") scale(" +
        (small ? 0.68 : 1) +
        ")",
    });
    for (const [cx, cy] of [start, finish])
      svg(mark, "circle", {
        cx,
        cy,
        r: small ? 2.5 : 3.6,
        fill: "currentColor",
        stroke: "var(--sea)",
        "stroke-width": 1.2,
      });
    svg(mark, "path", { class: "target", d });
  }
  function pin(layer, row, xy) {
    const mark = interactive(layer, row);
    const g = svg(mark, "g", { transform: "translate(" + xy + ")" });
    svg(g, "circle", { r: 12, class: "halo", fill: "currentColor" });
    svg(g, "path", {
      d: "M0 -6.5L6.5 0L0 6.5L-6.5 0Z",
      fill: "currentColor",
      stroke: "var(--sea)",
      "stroke-width": 1.4,
    });
    svg(g, "circle", { r: 8, fill: "transparent" });
  }
  function draw() {
    hide();
    const width = Math.max(260, Math.floor(area.getBoundingClientRect().width));
    const scale = width / 1000;
    const compact = width < 610;
    const tiny = width < 465;
    const insetScale = compact
      ? Math.min(1.35, (width - 12) / 200)
      : Math.max(0.9, scale * 1.22);
    const left = compact ? (width - 200 * insetScale) / 2 : 7;
    const top = compact
      ? width * 0.475 + 5
      : width * 0.47 - 132 * insetScale - 7;
    const height = compact ? top + 132 * insetScale + 8 : width * 0.47;
    map.setAttribute("height", Math.ceil(height));
    map.replaceChildren();
    const pos = (key) => places[key].xy.map((v) => v * scale);
    const eu = (key) => places[key].eu.map((v) => v * insetScale);
    drawLand(map, world, 0, 0, scale);
    const controls = {
      "india-korea": [777, 184],
      "china-sa": [735, 371],
      "china-cincinnati": [535, -60],
      "china-usa": [496, -121],
      "hk-cincinnati": [525, 274],
      "uk-cincinnati": [392, 88],
      "paraguay-brazil": [365, 345],
      "brazil-argentina": [359, 361],
      "japan-korea": [847, 177],
      "jeddah-manila": [720, 190],
    };
    for (const row of entries) {
      if (row.id === "eu-uk" || ["northampton", "ireland"].includes(row.point))
        continue;
      if (row.point) {
        pin(map, row, pos(row.point));
        continue;
      }
      const [start, finish] = row.routes[0];
      route(
        map,
        row,
        pos(start),
        pos(finish),
        controls[row.id].map((v) => v * scale),
      );
    }
    const names = [
      ["usa", -8, 6, "end", compact ? "US" : "United States"],
      ["cincinnati", 0, 17, "middle"],
      ["uk", -5, 15, "middle", "UK"],
      ["china", -5, -14, "end"],
      ["korea", 3, -12, "middle", tiny ? "S. Korea" : "South Korea"],
      ["japan", 8, 0, "start"],
      ["india", -7, -12, "end"],
      ["hongkong", 9, 7, "start"],
      ["thailand", 4, 17, "start"],
      ["brazil", 8, -4, "start"],
      ["paraguay", -7, -1, "end"],
      ["argentina", tiny ? -6 : 8, 4, tiny ? "end" : "start"],
      ["sa", 0, 17, "middle"],
      ["pretoria", 10, -7, "start"],
      ["jeddah", 0, 15, "middle"],
      ["manila", 8, 9, "start"],
      ["australia", 0, 16, "middle"],
      ["nz", 13, 16, "end", "New Zealand"],
    ];
    for (const [key, dx, dy, anchor, name] of names) {
      if (
        compact &&
        ["cincinnati", "pretoria", "thailand", "paraguay", "manila"].includes(
          key,
        )
      )
        continue;
      if (tiny && ["hongkong", "uk", "india"].includes(key)) continue;
      label(
        map,
        pos(key),
        name || places[key].name,
        dx,
        dy,
        anchor,
        compact ? 11 : 12,
      );
    }
    const detail = svg(map, "g", {
      transform: "translate(" + left + "," + top + ")",
    });
    svg(detail, "rect", {
      width: 200 * insetScale,
      height: 132 * insetScale,
      fill: "var(--sea)",
      stroke: "var(--border)",
      rx: 6,
    });
    drawLand(detail, europe, 0, 0, insetScale);
    const europeCase = lookup.get("eu-uk");
    for (const [a, b] of europeCase.routes) {
      const cp = a === "austria" ? [110, 68] : [133, 17];
      route(
        detail,
        europeCase,
        eu(a),
        eu(b),
        cp.map((n) => n * insetScale),
      );
    }
    for (const id of ["ireland", "northampton"])
      pin(detail, lookup.get(id), eu(id));
    for (const [key, dx, dy, anchor] of [
      ["uk", 0, -13, "middle"],
      ["ireland", -6, -14, "middle"],
      ["northampton", -10, 17, "middle"],
      ["germany", 0, -16, "start"],
      ["austria", 0, 15, "middle"],
    ]) {
      label(
        detail,
        eu(key),
        key === "uk" ? "UK" : places[key].name,
        dx,
        dy,
        anchor,
        11,
      );
    }
    show(selected);
  }
  let lastWidth = 0;
  const resize = new ResizeObserver(() => {
    if (area.clientWidth !== lastWidth) {
      lastWidth = area.clientWidth;
      draw();
    }
  });
  resize.observe(area);
  lastWidth = area.clientWidth;
  draw();
  return () => {
    hide();
    resize.disconnect();
    listeners.abort();
    map.replaceChildren();
  };
}
