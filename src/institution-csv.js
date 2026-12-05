const required = ['name', 'kind', 'country_code', 'city'];
const optional = ['campus', 'latitude', 'longitude', 'source_url'];

export function parseInstitutionCsv(text) {
  const records = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  function finishField() {
    row.push(field.trim());
    field = '';
    closed = false;
  }
  function finishRow() {
    finishField();
    if (row.some(Boolean)) records.push(row);
    row = [];
  }
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[index + 1] === '"') { field += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (char === ',') finishField();
    else if (char === '\n') finishRow();
    else if (char === '"' && !field && !closed) quoted = true;
    else if (closed || char === '"') throw new Error('Check the quoted fields in your CSV.');
    else field += char;
  }
  if (quoted) throw new Error('A quoted CSV field is missing its closing quote.');
  finishRow();
  const headers = records.shift()?.map(header => header.toLowerCase()) ?? [];
  if (!required.every(column => headers.includes(column)) || new Set(headers).size !== headers.length
    || headers.some(column => ![...required, ...optional].includes(column))) {
    throw new Error('Use the column names shown above.');
  }
  if (!records.length || records.length > 100) throw new Error('Choose a CSV with 1–100 records.');
  return records.map((entry, index) => {
    if (entry.length !== headers.length) throw new Error(`CSV record ${index + 2} has the wrong number of columns.`);
    return Object.fromEntries(headers.map((key, column) => [key, entry[column]]));
  });
}
