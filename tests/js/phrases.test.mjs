// 對話裡其他語言的字（js/phrases/*.json）：跟英文的對得起來。node --test tests/js/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { KEYS, inLang, t } from '../../frontend/js/i18n.js';

const DIR = new URL('../../frontend/js/phrases/', import.meta.url);
const SAME = new Proxy({}, { get: (_, name) => `{${String(name)}}` }); // 留著 {price} 這種位子
const blanks = (text) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();

for (const file of readdirSync(DIR)) {
  test(file, () => {
    for (const [key, text] of Object.entries(JSON.parse(readFileSync(new URL(file, DIR), 'utf8')))) {
      assert.ok(KEYS.en.includes(key), `${key} 已經沒有在用了`);
      assert.equal(blanks(text), blanks(inLang('en', () => t(key, SAME))), key);
    }
  });
}
