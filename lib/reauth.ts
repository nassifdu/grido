// Client-side: the session expired or the Bling connection is gone. Send the user
// straight through Bling OAuth again instead of showing a generic error.
export const LOGIN_URL = "/api/auth/login";

export function goToLogin(): void {
  window.location.assign(LOGIN_URL);
}

/** Returns true (and navigates away) when the response is a 401. */
export function redirectIfUnauthorized(res: Response): boolean {
  if (res.status !== 401) return false;
  goToLogin();
  return true;
}
