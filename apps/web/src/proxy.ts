import { type NextRequest, NextResponse } from "next/server";

/**
 * Sends anyone without a session to sign-in. The API checks the session's
 * signature on every call; this only saves a round trip to an empty screen.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has("d2c_session")) return NextResponse.next();
  // Vendor and courier partners sign in with their mobile number on their own page.
  const path = request.nextUrl.pathname;
  const vendor = path === "/v" || path.startsWith("/v/");
  const courier = path === "/p" || path.startsWith("/p/");
  // The main link opens the front page, where customers and businesses go different ways.
  if (path === "/") return NextResponse.redirect(new URL("/welcome", request.url));
  const url = new URL(vendor ? "/v/login" : courier ? "/p/login" : "/login", request.url);
  const next = path + request.nextUrl.search;
  if (next !== "/" && !vendor && !courier) url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except sign-in, the public pages (front page, customer portal and its help), the API, Next's files and public images.
  // The how-to guide (/help) is for the business side only, so it needs a sign-in.
  matcher: ["/((?!login|v/login|p/login|track|t$|welcome|join|developers|api|_next|brand|brands|favicon.ico|v-sw.js).*)"],
};
