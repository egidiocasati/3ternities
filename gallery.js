(() => {
  'use strict';
  const exhibition = document.querySelector('.exhibition');
  const works = document.getElementById('works');
  const slides = [...works.querySelectorAll('.work-item')];
  const previous = document.getElementById('previous');
  const next = document.getElementById('next');
  const playback = document.getElementById('playback');
  const announcement = document.getElementById('gallery-announcement');
  const position = document.getElementById('gallery-position');
  if (!exhibition || !slides.length || !previous || !next || !playback) return;

  const INTERVAL = 11000;
  const hoverDevice = matchMedia('(min-width: 900px) and (hover: hover) and (pointer: fine)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let current = 0;
  let playing = !reducedMotion.matches;
  let hovered = false;
  let suppressHover = false;
  let pinned = false;
  let keyboardMode = false;
  let keyboardFocus = false;
  let pointerHeld = false;
  let controlsHovered = false;
  let timer = null;
  let startedAt = 0;
  let remaining = INTERVAL;
  let touch = null;
  let ignoreClickUntil = 0;
  let noteScrollFrame = 0;

  const noteOpen = () => pinned || (hovered && !suppressHover && hoverDevice.matches);
  const blocked = () => !playing || hovered || noteOpen() || keyboardFocus || pointerHeld || controlsHovered || document.hidden;

  function stopClock() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
      remaining = Math.max(0, remaining - (performance.now() - startedAt));
    }
  }
  function syncClock() {
    if (blocked()) { stopClock(); return; }
    if (timer !== null) return;
    if (remaining <= 0) remaining = INTERVAL;
    startedAt = performance.now();
    timer = setTimeout(() => {
      timer = null;
      remaining = INTERVAL;
      if (!blocked()) select(current + 1, false);
      else syncClock();
    }, remaining);
  }
  function updatePlayback() {
    playback.textContent = playing ? 'Pause' : 'Play';
    playback.setAttribute('aria-label', playing ? 'Pause automatic rotation' : 'Start automatic rotation');
    playback.setAttribute('aria-pressed', String(!playing));
  }
  function updateNote() {
    const expanded = noteOpen();
    works.classList.toggle('is-expanded', expanded);
    slides.forEach((slide, i) => {
      const open = i === current && expanded;
      const button = slide.querySelector('.about-button');
      const panel = slide.querySelector('.curatorial-note');
      button.setAttribute('aria-expanded', String(open));
      panel.setAttribute('aria-hidden', String(!open));
      panel.inert = !open;
    });
    syncClock();
  }
  function select(index, manual) {
    stopClock();
    const old = slides[current];
    const focusedInside = old.contains(document.activeElement);
    const oldFocusedAbout = document.activeElement === old.querySelector('.about-button');
    current = (index % slides.length + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      const active = i === current;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
      slide.inert = !active;
      slide.querySelector('.work').tabIndex = active ? 0 : -1;
      slide.querySelector('.about-button').tabIndex = active ? 0 : -1;
    });
    if (manual && focusedInside) {
      const target = slides[current].querySelector(oldFocusedAbout ? '.about-button' : '.work');
      target.focus({preventScroll:true});
    }
    if (position) position.textContent = (current + 1) + ' / ' + slides.length;
    if (manual && window.scrollY > 0) window.scrollTo({top:0,behavior:'instant'});
    if (manual) announcement.textContent = slides[current].dataset.title + ', artwork ' + (current + 1) + ' of ' + slides.length;
    remaining = INTERVAL;
    updateNote();
  }
  function toggleNote() {
    if (noteOpen()) { pinned = false; suppressHover = hovered; }
    else { pinned = true; suppressHover = false; }
    updateNote();
    // On touch, keep the About button visible as the text expands below it.
    if (noteOpen() && !hoverDevice.matches) {
      cancelAnimationFrame(noteScrollFrame);
      noteScrollFrame = requestAnimationFrame(() => {
        if (!noteOpen()) return;
        const button = slides[current].querySelector('.about-button');
        const rect = button.getBoundingClientRect();
        if (rect.bottom > innerHeight - 24) button.scrollIntoView({block:'center',behavior:reducedMotion.matches?'instant':'smooth'});
      });
    }
  }

  slides.forEach((slide, i) => {
    slide.setAttribute('role','group');
    slide.setAttribute('aria-roledescription','slide');
    slide.setAttribute('aria-label', slide.dataset.title + ' — ' + (i + 1) + ' of ' + slides.length);
    slide.querySelector('.about-button').addEventListener('click', toggleNote);
  });
  exhibition.setAttribute('role','region');
  exhibition.setAttribute('aria-roledescription','carousel');
  works.setAttribute('aria-live','off');
  previous.addEventListener('click', () => select(current - 1, true));
  next.addEventListener('click', () => select(current + 1, true));
  playback.addEventListener('click', () => { playing = !playing; updatePlayback(); syncClock(); });

  works.addEventListener('pointerenter', e => {
    if (!hoverDevice.matches || e.pointerType !== 'mouse') return;
    hovered = true; suppressHover = false; updateNote();
  });
  works.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse') return;
    hovered = false; suppressHover = false; updateNote();
  });
  const controls = exhibition.querySelector('.exhibition-controls');
  controls.addEventListener('pointerenter', e => { if (hoverDevice.matches && e.pointerType === 'mouse') {controlsHovered=true;syncClock();} });
  controls.addEventListener('pointerleave', () => {controlsHovered=false;syncClock();});

  // On touch, swiping navigates; vertical scrolling and tapping a work still
  // behave natively. Suppress the synthetic click following a valid swipe.
  works.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || !e.target.closest('.work')) return;
    touch = {id:e.pointerId,x:e.clientX,y:e.clientY};
    pointerHeld = true; syncClock();
  });
  window.addEventListener('pointerup', e => {
    if (!touch || e.pointerId !== touch.id) return;
    const dx=e.clientX-touch.x, dy=e.clientY-touch.y;
    touch=null; pointerHeld=false;
    if (Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.25) {
      ignoreClickUntil=performance.now()+400;
      select(current+(dx<0?1:-1),true);
    } else syncClock();
  });
  window.addEventListener('pointercancel', e => {
    if (!touch || e.pointerId!==touch.id) return;
    touch=null;pointerHeld=false;syncClock();
  });
  works.addEventListener('click', e => {
    if (performance.now()<ignoreClickUntil && e.target.closest('.work')) {e.preventDefault();e.stopPropagation();}
  },true);

  // Keyboard navigation and reading pause the deck; touch button focus does
  // not accidentally leave it paused after closing a note.
  function syncFocus() {
    keyboardFocus = keyboardMode && exhibition.contains(document.activeElement);
    syncClock();
  }
  document.addEventListener('keydown', () => {keyboardMode=true;syncFocus();},true);
  document.addEventListener('pointerdown', () => {keyboardMode=false;syncFocus();},true);
  exhibition.addEventListener('focusin',syncFocus);
  exhibition.addEventListener('focusout',() => queueMicrotask(syncFocus));
  exhibition.addEventListener('keydown',e => {
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    if(e.key==='ArrowRight'){e.preventDefault();select(current+1,true);}
    else if(e.key==='ArrowLeft'){e.preventDefault();select(current-1,true);}
    else if(e.key==='Escape'&&noteOpen()){e.preventDefault();pinned=false;suppressHover=hovered;updateNote();}
  });
  document.addEventListener('visibilitychange',syncClock);
  const listenMedia = (media, handler) => media.addEventListener ? media.addEventListener('change',handler) : media.addListener(handler);
  listenMedia(hoverDevice,()=>{hovered=false;suppressHover=false;controlsHovered=false;updateNote();});
  listenMedia(reducedMotion,e=>{if(e.matches){playing=false;updatePlayback();syncClock();}});

  // Initialise the active slide before switching away from the readable
  // no-JS fallback, so the first painted enhanced frame has no flash.
  function requestedSlide() {
    const slug = new URLSearchParams(location.hash.slice(1)).get('work');
    return slides.findIndex(slide => slide.querySelector('.work').getAttribute('href') === slug + '/');
  }
  window.addEventListener('hashchange', () => {
    const index = requestedSlide();
    if (index >= 0) select(index, true);
  });
  select(Math.max(0,requestedSlide()),false);
  updatePlayback();
  document.documentElement.classList.add('carousel-ready');
  requestAnimationFrame(()=>requestAnimationFrame(()=>document.documentElement.classList.add('carousel-animated')));
  syncClock();
})();
