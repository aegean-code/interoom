import isoCodes from 'i18n-iso-countries/codes.json' with { type: 'json' };

const supported = new Set(isoCodes.map(([code]) => code));

export function countryFlagUrl(code) {
  if (typeof code !== 'string' || !/^[a-z]{2}$/i.test(code) || !supported.has(code.toUpperCase())) return null;
  return `/flags/${code.toLowerCase()}.webp`;
}
