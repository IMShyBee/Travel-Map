export function isMobileMapDevice({ userAgent = '', platform = '', maxTouchPoints = 0, userAgentData } = {}) {
  return userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Windows Phone|Mobile/i.test(userAgent)
    || (platform === 'MacIntel' && maxTouchPoints > 1);
}

export function amapSearchUrl(keyword, mobile) {
  const url = new URL('https://uri.amap.com/search');
  url.search = new URLSearchParams({ keyword, city: '360100', src: 'TripStarMap', callnative: mobile ? '1' : '0' });
  return url.href;
}

export function googleDirectionsUrl({ lat, lng }) {
  const url = new URL('https://www.google.com/maps/dir/');
  url.search = new URLSearchParams({ api: '1', destination: `${lat},${lng}`, travelmode: 'walking' });
  return url.href;
}
