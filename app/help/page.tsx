import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'

export default function HelpPage() {
  return <div className='section-page section-page-narrow'><h1>Помощь</h1><div className='content-card help-card'><p>В разделе «Работа» собраны задачи, сроки и календарь. В «Персонале» можно посмотреть и назначить задачи сотрудникам. Управление пользователями доступно администраторам.</p><p>Объявления и инструкции находятся в разделе «Важное».</p><Link href='/' className='back-link'><ArrowLeft size={16} />На главную</Link></div></div>
}
