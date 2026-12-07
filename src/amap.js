// Keep itinerary data in WGS84; AMap displays domestic map data in GCJ-02.
export function chinaMapCenter({ lat, lng }) {
  const x = lng - 105, y = lat - 35;
  const wave = (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
  const dLat = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*Math.sqrt(Math.abs(x)) + wave
    + ((20*Math.sin(y*Math.PI) + 40*Math.sin(y/3*Math.PI)) + (160*Math.sin(y/12*Math.PI) + 320*Math.sin(y*Math.PI/30))) * 2/3;
  const dLng = 300 + x + 2*y + .1*x*x + .1*x*y + .1*Math.sqrt(Math.abs(x)) + wave
    + ((20*Math.sin(x*Math.PI) + 40*Math.sin(x/3*Math.PI)) + (150*Math.sin(x/12*Math.PI) + 300*Math.sin(x/30*Math.PI))) * 2/3;
  const rad = lat * Math.PI / 180, e = .006693421622965943, a = 6378245;
  const m = 1 - e * Math.sin(rad) ** 2;
  return [lng + dLng * 180 / (a / Math.sqrt(m) * Math.cos(rad) * Math.PI), lat + dLat * 180 / (a * (1-e) / (m*Math.sqrt(m)) * Math.PI)];
}

export function loadAMap(key, serviceHost) {
  window._AMapSecurityConfig = { serviceHost };
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => finish(new Error('高德地图加载超时')), 10000);
    function finish(error) {
      clearTimeout(timeout);
      script.onload = script.onerror = null;
      if (error) { script.remove(); reject(error); }
      else resolve(window.AMap);
    }
    script.onload = () => finish(window.AMap?.Map ? null : new Error('高德地图接口不可用'));
    script.onerror = () => finish(new Error('无法连接高德地图'));
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}`;
    document.head.append(script);
  });
}
