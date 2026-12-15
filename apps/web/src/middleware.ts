import { NextResponse, type NextRequest } from 'next/server';

/** Без cookie сессии — сразу на страницу входа. Права всё равно проверяет API. */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (pathname.startsWith('/login') || req.cookies.has('sid')) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!api|_next|favicon.ico).*)'],
};
