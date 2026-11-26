import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

test('PWA обновляет скрипт даже при неизменном URL и сохраняет его для офлайн-режима', async () => {
  let handler
  let online = true
  let saved = new Response('Старая форма')
  runInNewContext(source, {
    URL,
    self: { location: { origin: 'https://app.test' }, addEventListener(name, callback) { if (name === 'fetch') handler = callback } },
    caches: { open: async () => ({ match: async () => saved.clone(), put: async (_request, response) => { saved = response } }) },
    fetch: async () => {
      if (!online) throw new TypeError('offline')
      return new Response('Добавить пункт')
    },
  })
  function request() {
    let response
    handler({ request: new Request('https://app.test/_next/static/chunks/app_work._.js'), respondWith(value) { response = value } })
    return response
  }
  assert.equal(await (await request()).text(), 'Добавить пункт')
  online = false
  assert.equal(await (await request()).text(), 'Добавить пункт')
})
