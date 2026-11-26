import { redirect } from 'next/navigation'
import { assignTaskHref } from '../../work/links'

export default function NewTaskPage() {
  redirect(assignTaskHref())
}
