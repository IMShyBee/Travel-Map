export function setupSheet(boards, onResize) {
  const handle = boards.querySelector('.sheet-handle');
  const plan = boards.querySelector('.plan');
  const mobile = matchMedia('(max-width:740px)');
  const levels = ['收起', '半展开', '全展开'];
  let level = 1;
  let start;
  let dragged = false;

  function snap(to, align = true) {
    level = Math.max(0, Math.min(2, to));
    boards.dataset.level = level;
    handle.setAttribute('aria-label', `行程面板：${levels[level]}，点击切换高度`);
    plan.inert = !!boards.querySelector('.map-expanded') || (mobile.matches && !level);
    boards.classList.remove('dragging');
    boards.style.removeProperty('--drag-height');
    if (align && mobile.matches) boards.scrollIntoView({ block: 'start' });
    onResize();
  }
  handle.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    handle.setPointerCapture(e.pointerId);
    dragged = false;
    start = { y: e.clientY, height: boards.querySelector('.map-slot').offsetHeight, id: e.pointerId };
  });
  handle.addEventListener('pointermove', e => {
    if (start?.id !== e.pointerId) return;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > 6) dragged = true;
    if (dragged) {
      boards.classList.add('dragging');
      boards.style.setProperty('--drag-height', `${start.height + dy}px`);
    }
  });
  handle.addEventListener('pointerup', e => {
    if (start?.id !== e.pointerId) return;
    const dy = e.clientY - start.y;
    start = null;
    if (dragged) snap(level - (Math.abs(dy) < 28 ? 0 : Math.sign(dy) * (Math.abs(dy) > boards.clientHeight * .58 ? 2 : 1)));
  });
  handle.addEventListener('lostpointercapture', () => {
    if (start) { start = null; snap(level, false); }
  });
  handle.addEventListener('click', e => {
    if (!dragged || !e.detail) snap((level + 1) % 3);
  });
  handle.addEventListener('keydown', e => {
    if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    snap(level + (e.key === 'ArrowUp' ? 1 : -1));
  });
  mobile.addEventListener('change', () => snap(1, false));
  snap(1, false);
  return () => { if (mobile.matches && level !== 1) snap(1); };
}
