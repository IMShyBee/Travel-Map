export function setupViewer(viewer) {
  const image = viewer.querySelector('img');
  const counter = viewer.querySelector('output');
  let items = [];
  let position = 0;
  let touch;
  function move(by) {
    position = (position + by + items.length) % items.length;
    image.src = items[position].url;
    image.alt = items[position].name;
    counter.textContent = `${position + 1} / ${items.length}`;
  }
  viewer.querySelector('[aria-label="上一张"]').onclick = () => move(-1);
  viewer.querySelector('[aria-label="下一张"]').onclick = () => move(1);
  viewer.querySelector('[aria-label="关闭大图"]').onclick = () => viewer.close();
  viewer.onclick = e => { if (e.target === viewer) viewer.close(); };
  viewer.onkeydown = e => {
    if (e.key === 'ArrowRight') move(1);
    if (e.key === 'ArrowLeft') move(-1);
  };
  viewer.ontouchstart = e => { touch = e.touches.length === 1 ? e.touches[0] : null; };
  viewer.ontouchend = e => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch.clientX;
    const dy = e.changedTouches[0].clientY - touch.clientY;
    if (Math.abs(dx) > Math.max(42, Math.abs(dy))) move(dx < 0 ? 1 : -1);
    touch = null;
  };
  viewer.onclose = () => { items = []; image.removeAttribute('src'); };
  return (photos, id) => {
    position = photos.findIndex(p => p.id === id);
    if (position < 0) return;
    items = photos;
    viewer.classList.toggle('single', items.length === 1);
    move(0);
    viewer.showModal();
  };
}
