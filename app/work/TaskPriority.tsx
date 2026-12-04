const labels: Record<string, string> = {
  низкий: 'Не срочная',
  средний: 'Обычная',
  высокий: 'Очень важная',
}

export function PriorityField({ priority = 'средний' }: { priority?: string }) {
  return <label>Приоритет<select name='priority' defaultValue={priority}>
    {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
  </select></label>
}

export default function TaskPriority({ priority }: { priority: string }) {
  return <span className='work-priority' data-priority={priority}><span className='sr-only'>Приоритет: </span>{labels[priority]}</span>
}
