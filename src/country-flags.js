// The Globe receives ISO 3166-1 alpha-2 codes from its filtered directory.
// Use small real flag images rather than platform-dependent regional emojis.
export function countryFlagUrl(code) {
  if (typeof code !== 'string' || !/^[a-z]{2}$/i.test(code)) return null;
  return `https://flagcdn.com/w40/${code.toLowerCase()}.png`;
}
