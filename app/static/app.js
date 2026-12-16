document.querySelectorAll("form[data-confirm]").forEach((form) => {
  form.addEventListener("submit", (event) => {
    if (!confirm(form.dataset.confirm)) event.preventDefault();
  });
});

document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(button.dataset.copy);
    button.textContent = "Copiado";
  });
});

const sendFile = (url, field, file, onProgress) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const body = new FormData();
    body.append(field, file);
    request.open("POST", url);
    request.upload.onprogress = (event) => onProgress(event.loaded / event.total);
    request.onload = () => (request.status < 400 ? resolve() : reject(new Error(`${file.name}: ${request.status}`)));
    request.onerror = () => reject(new Error(file.name));
    request.send(body);
  });

const uploadForm = document.querySelector("form[data-upload]");

if (uploadForm) {
  const status = uploadForm.querySelector("[data-upload-status]");
  const progress = uploadForm.querySelector("[data-progress]");
  const maxBytes = Number(uploadForm.dataset.maxMb || Infinity) * 1024 * 1024;
  const pathOf = (file) => file.webkitRelativePath || file.name;

  const uploadAll = async (files) => {
    const images = [...files].filter((file) => file.type.startsWith("image/") || /\.(jpe?g|png|tiff?|webp|gif|bmp)$/i.test(file.name));
    const heavy = images.filter((file) => file.size > maxBytes).map((file) => file.name);
    const queue = images.filter((file) => file.size <= maxBytes).sort((a, b) => pathOf(a).localeCompare(pathOf(b), undefined, { numeric: true }));
    if (!queue.length) {
      status.textContent = heavy.length ? `Pesan más de ${uploadForm.dataset.maxMb} MB: ${heavy.join(", ")}` : "No encontramos imágenes en lo que elegiste";
      return;
    }
    uploadForm.classList.add("is-uploading");
    if (progress) progress.hidden = false;
    const failed = [];
    for (const [index, file] of queue.entries()) {
      status.dataset.label = `Subiendo ${index + 1} de ${queue.length}`;
      status.textContent = status.dataset.label;
      await sendFile(uploadForm.action, "files", file, (part) => {
        status.textContent = `${status.dataset.label} · ${Math.round(part * 100)}%`;
        if (progress) progress.style.setProperty("--progress", (index + part) / queue.length);
      }).catch(() => failed.push(file.name));
    }
    if (failed.length || heavy.length) {
      status.textContent = [failed.length && `No se pudieron subir: ${failed.join(", ")}`, heavy.length && `Pesan más de ${uploadForm.dataset.maxMb} MB: ${heavy.join(", ")}`].filter(Boolean).join(" · ");
      uploadForm.classList.remove("is-uploading");
      status.insertAdjacentHTML("beforeend", ' · <a class="text-link" href="">Ver álbum</a>');
    } else {
      location.reload();
    }
  };

  uploadForm.querySelectorAll("input[type=file]").forEach((input) => input.addEventListener("change", () => input.files.length && uploadAll(input.files)));
  uploadForm.addEventListener("dragover", (event) => {
    event.preventDefault();
    uploadForm.classList.add("is-dragging");
  });
  uploadForm.addEventListener("dragleave", () => uploadForm.classList.remove("is-dragging"));
  uploadForm.addEventListener("drop", (event) => {
    event.preventDefault();
    uploadForm.classList.remove("is-dragging");
    uploadAll(event.dataTransfer.files);
  });
}

const lightbox = document.getElementById("lightbox");

if (lightbox) {
  const links = [...document.querySelectorAll("[data-lightbox]")];
  const image = lightbox.querySelector("img");
  const download = lightbox.querySelector("[data-download-link]");
  let current = 0;

  const show = (index) => {
    current = (index + links.length) % links.length;
    image.src = links[current].href;
    image.alt = links[current].querySelector("img").alt;
    download.href = links[current].dataset.download;
  };

  links.forEach((link, index) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      show(index);
      lightbox.showModal();
    });
  });

  lightbox.querySelector("[data-prev]").addEventListener("click", () => show(current - 1));
  lightbox.querySelector("[data-next]").addEventListener("click", () => show(current + 1));
  lightbox.querySelector("[data-close]").addEventListener("click", () => lightbox.close());
  lightbox.addEventListener("click", (event) => event.target === lightbox && lightbox.close());
  document.addEventListener("keydown", (event) => {
    if (!lightbox.open) return;
    if (event.key === "ArrowLeft") show(current - 1);
    if (event.key === "ArrowRight") show(current + 1);
  });
}

const loader = document.querySelector("[data-loader]");
const stackImages = [...document.querySelectorAll(".stack-item img")];
const whenReady = (image) => image.decode().catch(() => {});

stackImages.forEach((image) => whenReady(image).then(() => image.classList.add("is-loaded")));

if (loader) {
  const frames = [...loader.querySelectorAll(".frame")];
  const reels = stackImages.slice(0, frames.length);
  const count = loader.querySelector("[data-loader-count]");
  const started = performance.now();
  let exposed = 0;

  const reveal = () => {
    document.documentElement.classList.remove("is-loading");
    loader.classList.add("is-leaving");
    loader.addEventListener("transitionend", () => loader.classList.add("is-gone"), { once: true });
  };

  document.documentElement.classList.add("is-loading");
  reels.forEach((image, index) =>
    whenReady(image)
      .then(() => new Promise((resolve) => setTimeout(resolve, Math.max(0, ((index + 1) * 700) / reels.length - (performance.now() - started)))))
      .then(() => {
        frames[index].classList.add("is-exposed");
        exposed += 1;
        count.textContent = String(exposed).padStart(2, "0");
      })
  );
  Promise.race([Promise.all(reels.map(whenReady)), new Promise((resolve) => setTimeout(resolve, 12000))])
    .then(() => new Promise((resolve) => setTimeout(resolve, Math.max(0, 1500 - (performance.now() - started)))))
    .then(reveal);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const scatter = document.querySelector(".scatter");
const stack = document.querySelector(".photo-stack");
const end = document.querySelector(".album-end");

if (stack && end) {
  const title = end.querySelector(".album-end-title");
  const items = [...stack.querySelectorAll(".stack-item")];
  const dialog = document.querySelector("#lightbox");
  let step = 1;
  let busy = false;
  let wheel = 0;
  let spent = false;
  let lastWheel = 0;
  let touchY = 0;
  const go = (next) => {
    const root = document.documentElement;
    if (busy || next < 1 || next > items.length + 1 || root.classList.contains("is-loading") || root.classList.contains("view-film") || dialog?.open) return;
    busy = true;
    if (next > step) next > items.length ? end.classList.add("is-shown") : items[step].classList.add("is-down");
    else if (step > items.length) end.classList.remove("is-shown");
    else {
      const item = items[step - 1];
      item.classList.replace("is-down", "is-lifted");
      item.addEventListener("animationend", () => item.classList.remove("is-lifted"), { once: true });
    }
    step = next;
    wait(750).then(() => (busy = false));
  };
  const fit = () => {
    let low = 16;
    let high = title.clientHeight * 1.2;
    while (high - low > 1) {
      const size = (low + high) / 2;
      title.style.fontSize = `${size}px`;
      title.firstElementChild.offsetWidth > title.clientWidth || title.firstElementChild.offsetHeight > title.clientHeight ? (high = size) : (low = size);
    }
    title.style.fontSize = `${low}px`;
  };
  new ResizeObserver(fit).observe(end);
  document.fonts.ready.then(fit);
  document.fonts.addEventListener("loadingdone", fit);
  addEventListener("wheel", (event) => {
    if (event.timeStamp - lastWheel > 200) [wheel, spent] = [0, false];
    lastWheel = event.timeStamp;
    wheel += event.deltaY + event.deltaX;
    if (spent || Math.abs(wheel) < 30) return;
    spent = true;
    go(step + Math.sign(wheel));
  }, { passive: true });
  addEventListener("touchstart", (event) => (touchY = event.touches[0].clientY), { passive: true });
  addEventListener("touchend", (event) => {
    const delta = touchY - event.changedTouches[0].clientY;
    if (Math.abs(delta) > 40) go(step + Math.sign(delta));
  }, { passive: true });
  document.addEventListener("keydown", (event) => {
    const direction = ["ArrowDown", "PageDown", "ArrowRight", " "].includes(event.key) ? 1 : ["ArrowUp", "PageUp", "ArrowLeft"].includes(event.key) ? -1 : 0;
    if (!direction || event.repeat || event.target.closest("a, button, input, textarea, select")) return;
    event.preventDefault();
    go(step + direction);
  });
}

if (scatter) {
  const items = [...scatter.querySelectorAll(".scatter-item")];
  const place = () => items.forEach((item) => item.style.setProperty("--y", scatter.offsetTop + item.offsetTop + item.offsetHeight / 2));
  const follow = () => scatter.style.setProperty("--scroll", scrollY + innerHeight / 2);
  place();
  follow();
  addEventListener("scroll", () => requestAnimationFrame(follow), { passive: true });
  addEventListener("resize", () => requestAnimationFrame(() => (place(), follow())));
}

document.querySelectorAll(".scatter-item img").forEach((image) => whenReady(image).then(() => image.classList.add("is-loaded")));

if (scatter && document.documentElement.classList.contains("intro")) {
  const tiles = [...scatter.querySelectorAll(".scatter-item img")].filter((image) => image.parentElement.getBoundingClientRect().top < innerHeight);
  const ready = tiles.map((image) => Promise.race([whenReady(image), wait(800)]));
  tiles.forEach((image, index) => {
    const box = image.getBoundingClientRect();
    const depth = parseFloat(getComputedStyle(image.parentElement).scale) || 1;
    image.style.setProperty("--dx", `${(innerWidth / 2 - box.left - box.width / 2) / depth}px`);
    image.style.setProperty("--dy", `${(innerHeight / 2 - box.top - box.height / 2) / depth}px`);
    image.style.setProperty("--delay", `${(index * 400) / Math.max(tiles.length, 8)}ms`);
  });
  tiles
    .reduce(
      (chain, image, index) =>
        chain
          .then(() => ready[index])
          .then(() => image.classList.add("is-shown"))
          .then(() => wait(1360 / Math.max(tiles.length, 8))),
      Promise.resolve()
    )
    .then(() => wait(450))
    .then(() => {
      scatter.classList.add("is-spreading");
      document.documentElement.classList.remove("intro");
      return wait(1600);
    })
    .then(() => scatter.classList.remove("is-spreading"));
} else {
  document.documentElement.classList.remove("intro");
}

document.querySelectorAll("[data-view]").forEach((button, _, options) => {
  button.setAttribute("aria-pressed", String(document.documentElement.classList.contains("view-film") === (button.dataset.view === "film")));
  button.addEventListener("click", () => {
    document.documentElement.classList.toggle("view-film", button.dataset.view === "film");
    localStorage.setItem("albumView", button.dataset.view);
    options.forEach((option) => option.setAttribute("aria-pressed", String(option === button)));
    window.scrollTo(0, 0);
  });
});

const film = document.querySelector("[data-film]");

if (film) {
  const frames = [...film.querySelectorAll(".film-frame")];
  const photo = film.querySelector("[data-film-photo]");
  const count = film.querySelector("[data-film-count]");
  const download = film.querySelector("[data-film-download]");
  const play = film.querySelector("[data-film-play]");
  let active = 0;
  let timer = null;

  const select = (index) => {
    active = (index + frames.length) % frames.length;
    const frame = frames[active];
    const next = new Image();
    frames.forEach((item) => item.classList.toggle("is-active", item === frame));
    frame.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    count.textContent = String(active + 1).padStart(2, "0");
    download.href = frame.dataset.download;
    next.sizes = photo.sizes;
    next.srcset = frame.dataset.srcset;
    next.src = frame.dataset.src;
    photo.classList.add("is-swapping");
    whenReady(next).then(() => {
      if (frames[active] !== frame) return;
      photo.srcset = next.srcset;
      photo.src = next.src;
      photo.alt = frame.dataset.alt;
      photo.classList.remove("is-swapping");
    });
  };

  const toggle = () => {
    clearInterval(timer);
    timer = play.getAttribute("aria-pressed") === "true" ? null : setInterval(() => select(active + 1), 3500);
    play.setAttribute("aria-pressed", String(Boolean(timer)));
  };

  frames.forEach((frame, index) => frame.addEventListener("click", () => select(index)));
  photo.addEventListener("click", () => select(active + 1));
  play.addEventListener("click", toggle);
  film.querySelector("[data-film-restart]").addEventListener("click", () => select(0));
  film.querySelector("[data-film-prev]").addEventListener("click", () => select(active - 1));
  film.querySelector("[data-film-next]").addEventListener("click", () => select(active + 1));
  document.addEventListener("keydown", (event) => {
    if (!document.documentElement.classList.contains("view-film") || lightbox.open || event.target.closest("input, textarea")) return;
    if (["ArrowLeft", "ArrowUp"].includes(event.key)) select(active - 1);
    if (["ArrowRight", "ArrowDown"].includes(event.key)) select(active + 1);
    if (event.key === " " && !event.target.closest("button, a")) toggle();
    if (event.key.startsWith("Arrow") || (event.key === " " && !event.target.closest("button, a"))) event.preventDefault();
  });
}

document.querySelectorAll("[data-photo-grid]").forEach((grid) => {
  const reorder = (change) => {
    const before = new Map([...grid.children].map((li) => [li, li.getBoundingClientRect()]));
    change();
    [...grid.children].forEach((li) => {
      const from = before.get(li);
      const to = li.getBoundingClientRect();
      if (from && (from.left !== to.left || from.top !== to.top)) {
        li.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }], { duration: 450, easing: "cubic-bezier(0.3, 0.7, 0.3, 1)" });
      }
    });
  };

  grid.addEventListener("submit", async (event) => {
    const form = event.target.closest("form[data-photo-action]");
    if (!form || event.defaultPrevented) return;
    event.preventDefault();
    const item = form.closest("li");
    const frame = item.querySelector(".photo-frame");
    const action = form.dataset.photoAction;
    const turns = Number(form.elements.turns?.value || 0);
    if (item.classList.contains("is-busy")) return;
    item.classList.add("is-busy");
    if (action === "rotate") frame.style.transform = `rotate(${turns === 1 ? 90 : -90}deg)`;
    if (action === "delete") item.classList.add("is-leaving");
    const response = await fetch(form.action, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } }).catch(() => null);
    if (!response || !response.ok) {
      frame.style.transform = "";
      item.classList.remove("is-busy", "is-leaving");
      alert("No se pudo guardar el cambio. Intenta de nuevo.");
      return;
    }
    const photo = await response.json();
    if (action === "delete") {
      reorder(() => item.remove());
      document.querySelectorAll("[data-photo-count]").forEach((count) => (count.textContent = grid.children.length));
      if (!grid.children.length) location.reload();
    } else if (action === "cover") {
      reorder(() => grid.prepend(item));
    } else {
      const image = new Image();
      image.src = photo.thumb;
      await image.decode().catch(() => {});
      const img = frame.querySelector("img");
      frame.classList.add("is-instant");
      frame.style.transform = "";
      frame.style.setProperty("--r", photo.width / photo.height);
      img.src = photo.thumb;
      img.width = photo.width;
      img.height = photo.height;
      frame.offsetWidth;
      frame.classList.remove("is-instant");
    }
    grid.querySelectorAll("[data-photo-action=cover] button").forEach((button, index) => (index ? button.removeAttribute("aria-pressed") : button.setAttribute("aria-pressed", "true")));
    item.classList.remove("is-busy");
  });
});

const quickForm = document.querySelector("form[data-quick-upload]");

if (quickForm) {
  const input = quickForm.querySelector("input[type=file]");
  const status = quickForm.querySelector("[data-quick-status]");
  const max = Number(quickForm.dataset.max);
  const maxBytes = Number(quickForm.dataset.maxMb) * 1024 * 1024;
  input.addEventListener("change", () => {
    const heavy = [...input.files].filter((file) => file.size > maxBytes).map((file) => file.name);
    if (input.files.length > max || heavy.length) {
      status.textContent = heavy.length ? `Pesan más de ${quickForm.dataset.maxMb} MB: ${heavy.join(", ")}` : `Elige máximo ${max} fotos`;
      input.value = "";
      return;
    }
    status.textContent = input.files.length === 1 ? input.files[0].name : `${input.files.length} fotos elegidas`;
  });
  quickForm.addEventListener("submit", () => {
    const button = quickForm.querySelector("button[type=submit]");
    button.disabled = true;
    button.textContent = "Subiendo…";
    quickForm.classList.add("is-uploading");
  });
}
