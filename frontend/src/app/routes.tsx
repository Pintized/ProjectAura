import type { ComponentType } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import { PublicOnly, RequireAuth, RequireOnboarding } from './guards/guards'
import { AppShell } from './layout/AppShell'
import { AuthLayout } from './layout/AuthLayout'
import { RootLayout } from './layout/RootLayout'
import type { RouteHandle } from './layout/routeMeta'
import { NotFound, RouteError } from './RouteError'

/** Code-split each page: `lazy` loads the module the first time the route is visited. */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({ Component: (await load()).default })

/** `handle.title` names the view in the document title ("Budgets · Aura Economics", WCAG 2.4.2). */
const titled = (title: string): RouteHandle => ({ title })

/** Shared by the browser router (main.tsx) and the in-memory router used in tests. */
export const appRoutes: RouteObject[] = [
  {
    // Document title, focus and scroll on route changes, for every page (signed in or out).
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
      {
        element: <PublicOnly />,
        children: [
          {
            element: <AuthLayout />,
            children: [
              { path: 'login', handle: titled('Sign in'), lazy: page(() => import('@/features/auth/LoginPage')) },
              { path: 'register', handle: titled('Create account'), lazy: page(() => import('@/features/auth/RegisterPage')) },
              { path: 'forgot-password', handle: titled('Reset your password'), lazy: page(() => import('@/features/auth/ForgotPasswordPage')) },
            ],
          },
        ],
      },
      {
        // Outside PublicOnly: a reset link must work even in a browser that is still signed in (the reset signs it out).
        element: <AuthLayout />,
        children: [
          { path: 'reset-password', handle: titled('Choose a new password'), lazy: page(() => import('@/features/auth/ResetPasswordPage')) },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          { path: 'onboarding', handle: titled('Get started'), lazy: page(() => import('@/features/onboarding/OnboardingPage')) },
          {
            element: <RequireOnboarding />,
            children: [
              {
                element: <AppShell />,
                children: [
                  { index: true, element: <Navigate to="/dashboard" replace /> },
                  { path: 'dashboard', handle: titled('Dashboard'), lazy: page(() => import('@/features/dashboard/DashboardPage')) },
                  { path: 'accounts', handle: titled('Accounts'), lazy: page(() => import('@/features/accounts/AccountsPage')) },
                  { path: 'accounts/:accountId', handle: titled('Account details'), lazy: page(() => import('@/features/accounts/AccountDetailPage')) },
                  { path: 'transactions', handle: titled('Transactions'), lazy: page(() => import('@/features/transactions/TransactionsPage')) },
                  { path: 'budgets', handle: titled('Budgets'), lazy: page(() => import('@/features/budgets/BudgetsPage')) },
                  { path: 'insights', handle: titled('AI plan'), lazy: page(() => import('@/features/insights/InsightsPage')) },
                  { path: 'profile', handle: titled('Profile'), lazy: page(() => import('@/features/profile/ProfilePage')) },
                  { path: 'settings', handle: titled('Settings'), lazy: page(() => import('@/features/settings/SettingsPage')) },
                  { path: '*', handle: titled('Page not found'), element: <NotFound /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]
