/** Join a Vite `base` ("/" or "/Cascade/") and a public asset path. Pure, so Node tests can cover it. */
export function joinBase(base: string | undefined, path: string): string {
  const root = base && base.length > 0 ? base : "/";
  return `${root.endsWith("/") ? root : `${root}/`}${path.replace(/^\/+/, "")}`;
}
