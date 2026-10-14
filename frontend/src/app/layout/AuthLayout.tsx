import { ChartLine, ShieldCheck, Sparkles } from 'lucide-react'
import { Outlet } from 'react-router'
import { Logo } from './Logo'

const POINTS = [
  { Icon: ChartLine, title: 'All your accounts in one place', text: 'Balances, spending, and investments, in one clear picture.' },
  { Icon: Sparkles, title: 'Plain-language guidance', text: 'An AI summary and a concrete plan, without the jargon.' },
  { Icon: ShieldCheck, title: 'Read-only by design', text: 'We can never move money, pay bills, or place trades.' },
]

export function AuthLayout() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(0,32rem)]">
      <aside className="hidden flex-col justify-between bg-accent p-10 text-on-accent lg:flex">
        <Logo inverted />
        <div className="max-w-md">
          <p className="text-3xl leading-tight font-semibold">Understand your money. Know what to do next.</p>
          <ul className="mt-8 space-y-5">
            {POINTS.map(({ Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
                <div>
                  <p className="font-semibold">{title}</p>
                  <p className="text-sm opacity-90">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs opacity-80">CS 451 capstone · Team Aura · Sponsored by Commerce Bank</p>
      </aside>
      {/* id="main" + tabIndex -1: the route-change focus target when a page has no h1 yet. */}
      <main id="main" tabIndex={-1} className="flex flex-col justify-center px-4 py-10 outline-none sm:px-10">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <Outlet />
        </div>
      </main>
    </div>
  )
}
