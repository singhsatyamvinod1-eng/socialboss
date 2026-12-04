import { AppError } from './platforms.js';

export function parseXCookies(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 100000) {
    throw new AppError('Paste X cookies as JSON or a Cookie header (up to 100 KB).');
  }
  let input;
  try {
    if (/^[\[{]/.test(text.trim())) {
      const data = JSON.parse(text);
      input = Array.isArray(data) ? data : data.cookies;
    } else {
      input = text.trim().replace(/^cookie:\s*/i, '').split(';').filter(part => part.trim()).map(part => {
        const index = part.indexOf('=');
        if (index < 1) throw new Error();
        return { name: part.slice(0, index).trim(), value: part.slice(index + 1).trim(), domain: '.x.com' };
      });
    }
    if (!Array.isArray(input) || !input.length || input.length > 200) throw new Error();
    const cookies = input.map(cookie => {
      if (!cookie || typeof cookie.name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(cookie.name)
        || typeof cookie.value !== 'string' || /[\x00-\x20\x7f;]/.test(cookie.value)) throw new Error();
      const domain = cookie.domain || '.x.com';
      if (!['x.com', '.x.com', 'www.x.com', '.www.x.com'].includes(domain)) throw new Error();
      const expires = cookie.session === true ? -1 : (cookie.expires ?? cookie.expirationDate ?? -1);
      if (typeof expires !== 'number' || !Number.isFinite(expires) || (expires !== -1 && expires <= Date.now() / 1000)) throw new Error();
      const sameSite = { strict: 'Strict', lax: 'Lax', none: 'None', no_restriction: 'None', unspecified: 'Lax' }[String(cookie.sameSite || 'Lax').toLowerCase()];
      if (!sameSite || (cookie.path && (typeof cookie.path !== 'string' || !cookie.path.startsWith('/')))) throw new Error();
      return { name: cookie.name, value: cookie.value, domain, path: cookie.path || '/', expires,
        httpOnly: cookie.httpOnly ?? cookie.name === 'auth_token', secure: true, sameSite };
    });
    if (!cookies.some(cookie => cookie.name === 'auth_token' && cookie.value && cookie.path === '/')) {
      throw new AppError('The cookies must include a nonempty X auth_token cookie for /.');
    }
    return { cookies, origins: [] };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('Invalid cookies. Use an X cookie JSON export or Cookie header with unexpired x.com cookies.');
  }
}
