// 對話裡其他語言的字（js/phrases/*.json）：跟英文的對得起來。node --test tests/js/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../../frontend/js/phrases/', import.meta.url);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const en = read(new URL('../../frontend/i18n/en.json', import.meta.url));
const blanks = (text) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join(); // {price} 這種位子

for (const file of readdirSync(DIR)) {
  test(file, () => {
    for (const [key, text] of Object.entries(read(new URL(file, DIR)))) {
      assert.ok(key in en, `${key} 已經沒有在用了`);
      assert.equal(blanks(text), blanks(en[key]), key);
    }
  });
}
