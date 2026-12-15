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
  const input = uploadForm.querySelector("input[type=file]");
  const status = uploadForm.querySelector("[data-upload-status]");

  const uploadAll = async (files) => {
    uploadForm.classList.add("is-uploading");
    const failed = [];
    for (const [index, file] of [...files].entries()) {
      status.dataset.label = `Subiendo ${index + 1} de ${files.length}`;
      status.textContent = status.dataset.label;
      await sendFile(uploadForm.action, "files", file, (part) => {
        status.textContent = `${status.dataset.label} · ${Math.round(part * 100)}%`;
      }).catch(() => failed.push(file.name));
    }
    if (failed.length) {
      status.textContent = `No se pudieron subir: ${failed.join(", ")}`;
      uploadForm.classList.remove("is-uploading");
    } else {
      location.reload();
    }
  };

  input.addEventListener("change", () => input.files.length && uploadAll(input.files));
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

const inviteForm = document.querySelector("form[data-invite]");

if (inviteForm) {
  const status = inviteForm.querySelector("[data-upload-status]");
  const dropzone = inviteForm.querySelector("[data-dropzone]");
  const progress = inviteForm.querySelector("[data-progress]");
  const submit = inviteForm.querySelector("[type=submit]");
  const title = inviteForm.elements.title;
  const done = document.querySelector("[data-invite-done]");
  const maxBytes = Number(inviteForm.dataset.maxMb) * 1024 * 1024;
  const maxPhotos = Number(inviteForm.dataset.maxPhotos);
  const pathOf = (file) => file.webkitRelativePath || file.name;
  let chosen = [];

  const choose = (files) => {
    const images = [...files].filter((file) => file.type.startsWith("image/") || /\.(jpe?g|png|tiff?|webp|gif|bmp)$/i.test(file.name));
    const heavy = images.filter((file) => file.size > maxBytes);
    chosen = images
      .filter((file) => file.size <= maxBytes)
      .sort((a, b) => pathOf(a).localeCompare(pathOf(b), undefined, { numeric: true }))
      .slice(0, maxPhotos);
    const folder = images[0] && images[0].webkitRelativePath.split("/")[0];
    if (folder && !title.value) title.value = folder;
    status.textContent = chosen.length
      ? `${chosen.length} ${chosen.length === 1 ? "foto lista" : "fotos listas"}${heavy.length ? ` · ${heavy.length} pesan más de ${inviteForm.dataset.maxMb} MB y no se enviarán` : ""}`
      : "No encontramos imágenes en lo que elegiste";
    submit.disabled = !chosen.length;
  };

  inviteForm.querySelectorAll("input[type=file]").forEach((input) => input.addEventListener("change", () => choose(input.files)));
  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("is-dragging");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragging"));
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-dragging");
    choose(event.dataTransfer.files);
  });

  inviteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    inviteForm.classList.add("is-uploading");
    submit.disabled = true;
    const created = await fetch(inviteForm.action, { method: "POST", body: new FormData(inviteForm) }).catch(() => null);
    if (!created || !created.ok) {
      status.textContent = created && created.status === 410 ? "Este link ya expiró. Recarga la página." : "No se pudo empezar el envío. Inténtalo de nuevo.";
      inviteForm.classList.remove("is-uploading");
      submit.disabled = false;
      return;
    }
    const { upload_url: uploadUrl } = await created.json();
    const failed = [];
    progress.hidden = false;
    for (const [index, file] of chosen.entries()) {
      status.textContent = `Subiendo ${index + 1} de ${chosen.length}`;
      await sendFile(uploadUrl, "file", file, (part) => {
        progress.style.setProperty("--progress", (index + part) / chosen.length);
      }).catch(() => failed.push(file.name));
    }
    const sent = chosen.length - failed.length;
    inviteForm.hidden = true;
    done.hidden = false;
    done.querySelector("[data-invite-summary]").textContent =
      `Enviaste ${sent} ${sent === 1 ? "foto" : "fotos"} de «${title.value}». Aparecerán en la galería cuando se aprueben.` +
      (failed.length ? ` No se pudieron subir: ${failed.join(", ")}.` : "");
    window.scrollTo(0, 0);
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

  if (reels.every((image) => image.complete && image.naturalWidth)) {
    loader.classList.add("is-gone");
  } else {
    document.documentElement.classList.add("is-loading");
    reels.forEach((image, index) =>
      whenReady(image).then(() => {
        frames[index].classList.add("is-exposed");
        exposed += 1;
        count.textContent = String(exposed).padStart(2, "0");
      })
    );
    Promise.race([Promise.all(reels.map(whenReady)), new Promise((resolve) => setTimeout(resolve, 12000))])
      .then(() => new Promise((resolve) => setTimeout(resolve, Math.max(0, 900 - (performance.now() - started)))))
      .then(reveal);
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const scatter = document.querySelector(".scatter");
const stack = document.querySelector(".photo-stack");
const end = document.querySelector(".album-end");

if (stack && end) {
  const reveal = () => end.style.setProperty("--reveal", Math.min(Math.max(1 - (stack.getBoundingClientRect().bottom - innerHeight) / (innerHeight * 0.6), 0), 1));
  reveal();
  addEventListener("scroll", () => requestAnimationFrame(reveal), { passive: true });
  addEventListener("resize", () => requestAnimationFrame(reveal));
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
  const tiles = [...scatter.querySelectorAll(".scatter-item img")].filter((image) => image.getBoundingClientRect().top < innerHeight);
  tiles.forEach((image, index) => {
    const box = image.getBoundingClientRect();
    const depth = parseFloat(getComputedStyle(image.parentElement).scale) || 1;
    image.style.setProperty("--dx", `${(innerWidth / 2 - box.left - box.width / 2) / depth}px`);
    image.style.setProperty("--dy", `${(innerHeight / 2 - box.top - box.height / 2) / depth}px`);
    image.style.setProperty("--delay", `${index * 50}ms`);
  });
  tiles
    .reduce(
      (chain, image) =>
        chain
          .then(() => Promise.race([whenReady(image), wait(1500)]))
          .then(() => image.classList.add("is-shown"))
          .then(() => wait(170)),
      Promise.resolve()
    )
    .then(() => wait(450))
    .then(() => {
      scatter.classList.add("is-spreading");
      document.documentElement.classList.remove("intro");
      return wait(1200 + tiles.length * 50);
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
