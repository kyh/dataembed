import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Server components can't read the current pathname directly. Stamp it onto a
// request header for the routes whose layout needs it (the dashboard auth gate
// builds ?next= from it so a signed-out deep link returns after login).
export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ["/new", "/websets"],
};
