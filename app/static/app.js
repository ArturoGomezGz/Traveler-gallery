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
