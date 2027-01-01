// The game also sends joined before showing a deceased character's heirs.
// Set the identity then, but only start the tour once a playable state arrives.
export function createOnboarding(getPlayer, openSettings) {
  const dialog = document.getElementById('onboarding');
  const pages = [...dialog.querySelectorAll('section')];
  const title = document.getElementById('onboardingTitle');
  const progress = document.getElementById('onboardingProgress');
  const replay = document.getElementById('replayOnboarding');
  const next = document.getElementById('onboardingNext');
  const back = document.getElementById('onboardingBack');
  const finish = document.getElementById('onboardingFinish');
  const api = document.getElementById('onboardingApi');
  const seen = new Set(); // Remain dismissible even when the browser blocks storage.
  let key = '';
  let step = 0;

  function show(i) {
    step = i;
    const last = i === pages.length - 1;
    pages.forEach((page, n) => { page.hidden = n !== i; });
    dialog.dataset.step = String(i + 1);
    title.textContent = pages[i].dataset.title;
    progress.textContent = `${i + 1} / ${pages.length}`;
    back.hidden = i === 0;
    next.hidden = last;
    api.hidden = finish.hidden = !last;
    dialog.querySelector('.introPages').scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    title.focus({ preventScroll: true });
  }

  function start() {
    const player = getPlayer();
    if (!player || player.dead || dialog.open) return;
    document.getElementById('onboardingPlace').textContent = player.place || '这片大陆';
    show(0);
  }

  function dismiss() {
    if (key) {
      seen.add(key);
      try { localStorage.setItem(key, '1'); } catch { /* Use in-memory fallback. */ }
    }
    dialog.close();
  }

  replay.addEventListener('click', start);
  next.addEventListener('click', () => show(step + 1));
  back.addEventListener('click', () => show(step - 1));
  finish.addEventListener('click', dismiss);
  document.getElementById('onboardingSkip').addEventListener('click', dismiss);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  api.addEventListener('click', () => {
    dismiss();
    openSettings();
  });

  function reset() {
    key = '';
    replay.hidden = true;
    if (dialog.open) dialog.close();
  }

  return {
    reset,
    setOwner(ownerId) {
      const id = ownerId ? 'realm.onboarding.v1:' + ownerId : '';
      if (key !== id) reset();
      key = id;
    },
    enter() {
      if (!key) return;
      replay.hidden = false;
      if (getPlayer().gen > 1 || seen.has(key)) return;
      try { if (localStorage.getItem(key) === '1') return; } catch { /* Optional. */ }
      start();
    },
  };
}
