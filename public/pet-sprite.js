// Local transparent sprite sheets. One live animation, shared by the drawer and its launcher.
export function createPetPlayer(launcher) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const icon = launcher && createCanvas(launcher, 80);
  let hero, thumbs, sheet, manifest, wanted, timer, frame = 0;
  let busy = false;
  const previews = new Set();

  function createCanvas(parent, size) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.className = 'cmp-sprite';
    parent.appendChild(canvas);
    return canvas;
  }

  async function load(id, action) {
    manifest ||= await fetch('art/companions/manifest.json').then(r => r.json());
    const spec = manifest[id][action];
    const response = await fetch(spec.src);
    if (!response.ok) throw new Error('Pet sheet unavailable');
    const image = await createImageBitmap(await response.blob());
    return { id, action, spec, image };
  }

  function paint(canvas, clip, index) {
    const { image, spec, id, action } = clip;
    const { width, height, columns, bounds } = spec;
    const box = bounds || { x: 0, y: 0, width, height };
    const x = (index % columns) * width + box.x;
    const y = Math.floor(index / columns) * height + box.y;
    const size = canvas.width;
    const scale = size / Math.max(box.width, box.height);
    const w = box.width * scale, h = box.height * scale;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, x, y, box.width, box.height, (size - w) / 2, (size - h) / 2, w, h);
    if (canvas.dataset.petId !== id) canvas.dataset.petId = id;
    if (canvas.dataset.action !== action) canvas.dataset.action = action;
    if (canvas.dataset.ready !== 'true') canvas.dataset.ready = 'true';
  }

  function activeCanvas() {
    return wanted?.open ? hero : icon;
  }

  function current() {
    return wanted && sheet?.id === wanted.id && sheet.action === wanted.action;
  }

  function draw() {
    clearTimeout(timer);
    if (document.hidden || !current()) return;
    const canvas = activeCanvas();
    if (!canvas) return;
    if (reduced.matches) frame = 0;
    paint(canvas, sheet, frame);
    const { fps, frames } = sheet.spec;
    if (!reduced.matches && frames > 1) {
      timer = setTimeout(() => {
        frame = (frame + 1) % frames;
        draw();
      }, 1000 / fps);
    }
  }

  // Queue thumbnails one at a time. At rest only the active sheet and tiny canvases remain.
  async function pump() {
    if (busy || !wanted || document.hidden) return;
    busy = true;
    try {
      while (wanted && !document.hidden) {
        if (!current()) {
          sheet?.image.close();
          sheet = null;
          const request = wanted;
          try {
            sheet = await load(request.id, request.action);
          } catch {
            if (request !== wanted) continue;
            activeCanvas().dataset.ready = 'false';
            return;
          }
          if (!current()) continue;
          frame = 0;
          draw();
        }
        if (!wanted.open || !thumbs) break;
        const id = Object.keys(thumbs).find(key => !previews.has(key));
        if (!id) break;
        const same = id === sheet.id && sheet.action === 'idle';
        let clip;
        try {
          clip = same ? sheet : await load(id, 'idle');
          paint(thumbs[id], clip, 0);
        } catch {
          // The existing SVG remains available if one pack fails.
          thumbs[id].dataset.ready = 'false';
        } finally {
          if (!same) clip?.image.close();
          previews.add(id);
        }
      }
    } finally {
      busy = false;
      if (!wanted) {
        sheet?.image.close();
        sheet = null;
      }
    }
  }

  function update(id, action, open) {
    const previous = wanted;
    if (previous?.id === id && previous.action === action && previous.open === open) return;
    clearTimeout(timer);
    wanted = id && (open || icon) ? { id, action, open } : null;
    if (!wanted) {
      if (icon) icon.dataset.ready = 'false';
      if (hero) hero.dataset.ready = 'false';
      if (!busy) {
        sheet?.image.close();
        sheet = null;
      }
      return;
    }
    const canvas = activeCanvas();
    if (canvas.dataset.petId !== id) {
      // Keep the selected character visible while its full sheet decodes.
      const preview = thumbs?.[id];
      if (preview?.dataset.ready === 'true') {
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        canvas.getContext('2d').drawImage(preview, 0, 0, canvas.width, canvas.height);
        canvas.dataset.petId = id;
        canvas.dataset.action = 'idle';
        canvas.dataset.ready = 'preview';
      } else canvas.dataset.ready = 'false';
    }
    if (current()) draw();
    pump();
  }

  document.addEventListener('visibilitychange', () => {
    draw();
    pump();
  });
  reduced.addEventListener?.('change', draw);

  return {
    attach(avatar, buttons) {
      hero = createCanvas(avatar, 400);
      thumbs = {};
      for (const [id, btn] of Object.entries(buttons)) {
        thumbs[id] = createCanvas(btn, 112);
      }
    },
    update,
  };
}
