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

const uploadForm = document.querySelector("form[data-upload]");

if (uploadForm) {
  const input = uploadForm.querySelector("input[type=file]");
  const status = uploadForm.querySelector("[data-upload-status]");

  const sendFile = (file) =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      const body = new FormData();
      body.append("files", file);
      request.open("POST", uploadForm.action);
      request.upload.onprogress = (event) => {
        status.dataset.percent = Math.round((event.loaded / event.total) * 100);
        status.textContent = `${status.dataset.label} · ${status.dataset.percent}%`;
      };
      request.onload = () => (request.status < 400 ? resolve() : reject(new Error(`${file.name}: ${request.status}`)));
      request.onerror = () => reject(new Error(file.name));
      request.send(body);
    });

  const uploadAll = async (files) => {
    uploadForm.classList.add("is-uploading");
    const failed = [];
    for (const [index, file] of [...files].entries()) {
      status.dataset.label = `Subiendo ${index + 1} de ${files.length}`;
      status.textContent = status.dataset.label;
      await sendFile(file).catch(() => failed.push(file.name));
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

if (scatter && document.documentElement.classList.contains("intro")) {
  const tiles = [...scatter.querySelectorAll(".scatter-item img")].filter((image) => image.getBoundingClientRect().top < innerHeight);
  sessionStorage.setItem("intro", "1");
  tiles.forEach((image, index) => {
    const box = image.getBoundingClientRect();
    image.style.setProperty("--dx", `${innerWidth / 2 - box.left - box.width / 2}px`);
    image.style.setProperty("--dy", `${innerHeight / 2 - box.top - box.height / 2}px`);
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
