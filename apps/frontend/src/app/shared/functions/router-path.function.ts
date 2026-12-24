export function routerPath(url: string): string {
  return url.split(/[?#]/, 1)[0];
}
