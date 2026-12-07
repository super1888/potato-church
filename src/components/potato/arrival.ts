export const arrivalCookie = 'potato_arrival';

export function prepareArrival(path:string) {
  const scope = new URL(path,location.origin).pathname;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = arrivalCookie + '=' + encodeURIComponent(path) + '; Path=' + scope + '; Max-Age=600; SameSite=Lax' + secure;
}

export function clearArrival(path:string) {
  document.cookie = arrivalCookie + '=; Path=' + new URL(path,location.origin).pathname + '; Max-Age=0; SameSite=Lax';
}
