export function assignTaskHref(employee?: number) {
  return employee === undefined ? '/work?create=task' : `/work?create=task&employee=${employee}`
}

export function employeeTasksHref(employee: number) {
  return `/work?employee=${employee}`
}

export function taskLinkIntent(params: URLSearchParams) {
  const value = params.get('employee') ?? ''
  const id = Number(value)
  return { create: params.has('create'), employee: /^[1-9]\d*$/.test(value) && Number.isSafeInteger(id) ? id : null }
}

export function assignableEmployee<T extends { id: number; assignable: boolean }>(people: T[], id: number | null) {
  return people.find(person => person.id === id && person.assignable)
}
