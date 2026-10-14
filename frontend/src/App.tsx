import { createBrowserRouter, RouterProvider } from 'react-router'
import { Providers } from './app/Providers'
import { appRoutes } from './app/routes'

const router = createBrowserRouter(appRoutes)

export default function App() {
  return (
    <Providers>
      <RouterProvider router={router} />
    </Providers>
  )
}
