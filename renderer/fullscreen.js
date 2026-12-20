'use strict';
// Full-screen "Now Playing" view. It mirrors the player bar (so it works the same
// for Spotify and local files) and forwards its buttons to the bar's buttons.
(() => {
  const fs = $('fs');
  let open = false, idleTimer = 0, raf = 0;

  // The bar's elements are the source of truth; copy what changed each frame.
  function sync() {
    if (!open) return;
    const art = $('npArt').dataset.full || $('npArt').getAttribute('src');
    if ($('fsArt').getAttribute('src') !== art) {
      if (art) { $('fsArt').src = art; $('fsBg').src = art; } else { $('fsArt').removeAttribute('src'); $('fsBg').removeAttribute('src'); }
      fs.classList.toggle('no-art', !art);
      $('fsArt').classList.remove('swap'); void $('fsArt').offsetWidth; $('fsArt').classList.add('swap');
    }
    if ($('fsTitle').textContent !== $('npTitle').textContent) $('fsTitle').textContent = $('npTitle').textContent;
    if ($('fsArtist').innerHTML !== $('npArtist').innerHTML) $('fsArtist').innerHTML = $('npArtist').innerHTML;
    $('fsPos').textContent = $('posTime').textContent;
    $('fsDur').textContent = $('durTime').textContent;
    if (document.activeElement !== $('fsSeek')) {
      $('fsSeek').value = $('seek').value;
      $('fsSeek').style.setProperty('--pct', `${$('seek').value / 10}%`);
    }
    $('fsPlay').innerHTML = $('playBtn').innerHTML;
    if (document.activeElement !== $('fsVolume') && $('fsVolume').value !== $('volume').value) {
      $('fsVolume').value = $('volume').value;
    }
    $('fsVolume').style.setProperty('--pct', `${$('fsVolume').value}%`);
    $('fsVolText').textContent = $('fsVolume').value;
    $('fsShuffle').classList.toggle('on', $('shuffleBtn').classList.contains('on'));
    $('fsRepeat').classList.toggle('on', $('repeatBtn').classList.contains('on'));
    if ($('fsRepeat').innerHTML !== $('repeatBtn').innerHTML) $('fsRepeat').innerHTML = $('repeatBtn').innerHTML;
    raf = requestAnimationFrame(sync);
  }

  // Hide the pointer and the exit button after a few seconds without movement.
  function wake() {
    fs.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => open && fs.classList.add('idle'), 3000);
  }

  function enter() {
    if (open) return;
    open = true;
    fs.classList.remove('hidden');
    fs.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => fs.classList.add('show'));
    window.spyclean.setFullscreen?.(true).catch(() => {});
    wake();
    sync();
  }

  function exit() {
    if (!open) return;
    open = false;
    cancelAnimationFrame(raf);
    clearTimeout(idleTimer);
    fs.classList.remove('show', 'idle');
    fs.setAttribute('aria-hidden', 'true');
    setTimeout(() => { if (!open) fs.classList.add('hidden'); }, 220);
    window.spyclean.setFullscreen?.(false).catch(() => {});
  }

  const toggle = () => (open ? exit() : enter());
  window.fullscreenView = { enter, exit, toggle, isOpen: () => open };

  $('fsBtn').onclick = enter;
  $('fsExit').onclick = exit;
  $('npArt').addEventListener('dblclick', (e) => { e.stopPropagation(); enter(); });
  fs.addEventListener('mousemove', wake);
  fs.addEventListener('dblclick', (e) => { if (!e.target.closest('button, input')) exit(); });

  // Buttons press the matching player-bar button, so both sources behave the same.
  for (const [mine, bar] of [['fsPlay', 'playBtn'], ['fsPrev', 'prevBtn'], ['fsNext', 'nextBtn'], ['fsShuffle', 'shuffleBtn'], ['fsRepeat', 'repeatBtn']]) {
    $(mine).onclick = () => { $(bar).click(); wake(); };
  }
  // Dragging the big progress bar drives the bar's slider (and its seek logic).
  $('fsSeek').addEventListener('input', () => {
    $('fsSeek').style.setProperty('--pct', `${$('fsSeek').value / 10}%`);
    $('seek').value = $('fsSeek').value;
    $('seek').dispatchEvent(new Event('input'));
  });
  $('fsSeek').addEventListener('change', () => {
    $('seek').value = $('fsSeek').value;
    $('seek').dispatchEvent(new Event('change'));
    $('fsSeek').blur();
  });
  // The big volume slider drives the player bar's slider (Spotify or local).
  $('fsVolume').addEventListener('input', () => {
    $('volume').value = $('fsVolume').value;
    $('volume').dispatchEvent(new Event('input'));
    wake();
  });
  $('fsVolume').addEventListener('change', () => $('fsVolume').blur());
  fs.addEventListener('wheel', (e) => {   // scroll anywhere to change volume
    const v = Math.max(0, Math.min(100, Number($('volume').value) + (e.deltaY < 0 ? 5 : -5)));
    $('volume').value = v; $('volume').dispatchEvent(new Event('input'));
    $('fsVolume').value = v; wake();
  }, { passive: true });
  $('fsArtist').addEventListener('click', (e) => {   // artist links leave full screen and open the page
    if (e.target.closest('[data-artist]')) { exit(); $('npArtist').querySelector(`[data-artist="${e.target.closest('[data-artist]').dataset.artist}"]`)?.click(); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F11') { e.preventDefault(); toggle(); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); exit(); }
    else if (open && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      if (e.key === 'ArrowRight') { $('nextBtn').click(); wake(); }
      else if (e.key === 'ArrowLeft') { $('prevBtn').click(); wake(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const v = Math.max(0, Math.min(100, Number($('volume').value) + (e.key === 'ArrowUp' ? 5 : -5)));
        $('volume').value = v; $('volume').dispatchEvent(new Event('input')); wake();
      }
    }
  });
})();
