import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInstitutionCsv } from '../src/institution-csv.js';

test('institution CSV accepts BOM, CRLF and quoted fields', () => {
  const records = parseInstitutionCsv('\uFEFFname,kind,country_code,city,campus\r\n"Name, ""North""",university,GB,London,\r\n');
  assert.deepEqual(records, [{ name: 'Name, "North"', kind: 'university', country_code: 'GB', city: 'London', campus: '' }]);
});
test('institution CSV reports malformed rows and unsupported columns', () => {
  assert.throws(() => parseInstitutionCsv('name,kind,country_code,city\na,b,GB'), /record 2/);
  assert.throws(() => parseInstitutionCsv('name,kind,country_code,city\n"a,b,GB,c'), /closing quote/);
  assert.throws(() => parseInstitutionCsv('name,kind,country_code,city,verified\na,b,GB,c,yes'), /column names/);
});
