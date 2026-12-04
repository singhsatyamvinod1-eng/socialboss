import { AppError } from './platforms.js';

export function normalizeHashtags(value) {
  const input = typeof value === 'string' ? value.split(/[\s,]+/u).filter(Boolean) : value;
  if (!Array.isArray(input) || !input.length || input.length > 1000) throw new AppError('Enter between 1 and 30 unique hashtags.');
  const tags = input.flatMap(tag => {
    if (typeof tag !== 'string') throw new AppError('Enter valid hashtags.');
    return tag.trim().replace(/^#/, '').split('#').map(part => {
      const clean = part.normalize('NFC').toLowerCase();
      if (!/^[\p{L}\p{M}\p{N}_]{1,100}$/u.test(clean)) throw new AppError('Hashtags may contain letters, numbers and underscores only, up to 100 characters each.');
      return clean;
    });
  });
  const unique = [...new Set(tags)];
  if (unique.length > 30) throw new AppError('Enter no more than 30 unique hashtags.');
  return unique;
}

export function matchingHashtags(caption, allowed) {
  const found = new Set([...String(caption || '').normalize('NFC').matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu)].map(match => match[1].toLowerCase()));
  return allowed.filter(tag => found.has(tag));
}
