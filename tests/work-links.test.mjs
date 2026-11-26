import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as links from '../app/work/links.ts'

const people = [{ id: 2, assignable: true }, { id: 3, assignable: false }]

test('ссылка назначения из карточки открывает форму для выбранного сотрудника', () => {
  const url = new URL(links.assignTaskHref(2), 'http://localhost')
  assert.equal(url.pathname, '/work')
  assert.deepEqual(links.taskLinkIntent(url.searchParams), { create: true, employee: 2 })
  assert.equal(links.assignableEmployee(people, 2)?.id, 2)
})

test('общее назначение не выбирает сотрудника', () => {
  const url = new URL(links.assignTaskHref(), 'http://localhost')
  assert.deepEqual(links.taskLinkIntent(url.searchParams), { create: true, employee: null })
})

test('ссылка на задачи сотрудника задаёт фильтр, а не открывает форму', () => {
  const url = new URL(links.employeeTasksHref(2), 'http://localhost')
  assert.equal(url.pathname, '/work')
  assert.deepEqual(links.taskLinkIntent(url.searchParams), { create: false, employee: 2 })
})

test('недоступный или некорректный сотрудник не подставляется', () => {
  for (const query of ['employee=0', 'employee=1e2', 'employee=2.5', 'employee=9007199254740993']) {
    assert.equal(links.taskLinkIntent(new URLSearchParams(query)).employee, null)
  }
  assert.equal(links.assignableEmployee(people, 3), undefined)
  assert.equal(links.assignableEmployee(people, 4), undefined)
})
